import { Hono, type Context } from "hono";
import { z } from "zod";
import { ATTRIBUTE_NAMES, EMPLOYMENT_TYPES, OPERATORS, PAY_TYPES } from "../domain/types.js";
import { AppError, invalid, notFound } from "../services/errors.js";
import type { Command, PolicyEngine } from "../services/engine.js";
import type { Queries } from "../services/queries.js";
import type { Store } from "../store/store.js";
import { idempotency, requestLog, type LogFn } from "./middleware.js";
import {
  addMemberSchema,
  createGroupSchema,
  createPolicySchema,
  createPolicyTypeSchema,
  changeAttributesSchema,
  createEmployeeSchema,
  createRuleSchema,
  endMemberSchema,
  isoDate,
  resolveSchema,
  retireRuleSchema,
  updateRuleSchema,
} from "./schemas.js";

async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw invalid("Request body must be JSON");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw invalid(`Invalid request: ${first.path.join(".") || "body"} ${first.message}`, z.treeifyError(parsed.error));
  }
  return parsed.data;
}

function dateParam(c: Context, name: string, fallback: string): string {
  const v = c.req.query(name) ?? fallback;
  if (!isoDate.safeParse(v).success) throw invalid(`Query parameter "${name}" must be YYYY-MM-DD`);
  return v;
}

function intParam(c: Context, name: string, fallback: number, min: number, max: number): number {
  const v = Number(c.req.query(name) ?? fallback);
  if (!Number.isInteger(v) || v < min || v > max) throw invalid(`Query parameter "${name}" must be an integer ${min}–${max}`);
  return v;
}

const actor = (c: Context) => c.req.header("x-actor") ?? "admin";

export interface ApiDeps {
  engine: PolicyEngine;
  queries: Queries;
  store: Store;
  today: () => string;
  log: LogFn;
}

export function createApi({ engine, queries, store, today, log }: ApiDeps): Hono {
  const api = new Hono();

  api.use("*", requestLog(log));
  api.use("*", idempotency());

  api.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
    }
    log({ level: "error", msg: "unhandled", error: String(err), stack: (err as Error).stack, path: c.req.path });
    return c.json({ error: { code: "internal", message: "Internal error" } }, 500);
  });

  api.get("/health", (c) => c.json({ ok: true }));

  // ---- Catalog / metadata for the admin app ----
  api.get("/meta", (c) =>
    c.json({
      today: today(),
      policyTypes: store.listPolicyTypes(),
      policies: store.listPolicies(),
      groups: store.listGroups().map((g) => ({ id: g.id, name: g.name })),
      departments: queries.departments(),
      attributes: ATTRIBUTE_NAMES,
      operators: OPERATORS,
      employmentTypes: EMPLOYMENT_TYPES,
      payTypes: PAY_TYPES,
      employees: store.listEmployees().map((e) => ({ id: e.id, name: e.name })),
    }),
  );
  api.get("/policy-types", (c) => c.json(store.listPolicyTypes()));
  api.get("/policies", (c) => c.json(queries.policyCatalog(dateParam(c, "asOf", today()))));
  api.get("/policies/:id/holders", (c) => c.json(queries.holders(c.req.param("id"), dateParam(c, "asOf", today()))));
  api.get("/groups", (c) => c.json(store.listGroups()));
  api.get("/overview", (c) => c.json(queries.overview(dateParam(c, "asOf", today()), intParam(c, "days", 90, 1, 730))));

  // ---- Employees ----
  api.get("/employees", (c) =>
    c.json(
      queries.employees({
        asOf: dateParam(c, "asOf", today()),
        q: c.req.query("q"),
        department: c.req.query("department"),
        limit: intParam(c, "limit", 50, 1, 200),
        cursor: c.req.query("cursor"),
      }),
    ),
  );
  api.get("/employees/:id", (c) => c.json(queries.employeeDetail(c.req.param("id"), dateParam(c, "asOf", today()))));

  // ---- Task 2: resolve + explain ----
  api.post("/resolve", async (c) => {
    const { employeeIds, asOf } = await body(c, resolveSchema);
    return c.json({ asOf, results: engine.resolve(employeeIds, asOf) });
  });
  api.get("/employees/:id/assignments", (c) => {
    const asOf = dateParam(c, "asOf", today());
    const [result] = engine.resolve([c.req.param("id")], asOf);
    if ("error" in result) throw notFound("Employee", c.req.param("id"));
    return c.json(result);
  });
  api.get("/employees/:id/assignments/:typeKey/explain", (c) =>
    c.json(engine.explain(c.req.param("id"), c.req.param("typeKey"), dateParam(c, "asOf", today()))),
  );
  api.get("/employees/:id/timeline", (c) => c.json(engine.timeline(c.req.param("id"))));

  // ---- Task 3: writes. Each has a /preview twin that runs the same command on a copy. ----
  const write = (method: "post" | "put" | "patch", path: string, build: (c: Context) => Promise<Command>) => {
    api[method](path, async (c) => c.json(engine.execute(await build(c), actor(c)), method === "post" ? 201 : 200));
    api.post(`${path}/preview`, async (c) => c.json(engine.preview(await build(c), actor(c))));
  };

  write("post", "/employees", async (c) => ({ type: "createEmployee", input: await body(c, createEmployeeSchema) }));
  write("patch", "/employees/:id/attributes", async (c) => {
    const b = await body(c, changeAttributesSchema);
    return { type: "changeAttributes", employeeId: c.req.param("id")!, ...b };
  });

  api.get("/rules", (c) => c.json(queries.rules(dateParam(c, "asOf", today()))));
  api.get("/rules/:id", (c) => {
    const versions = store.ruleHistory(c.req.param("id"));
    if (versions.length === 0) throw notFound("Rule", c.req.param("id"));
    return c.json({ ruleId: c.req.param("id"), versions });
  });
  write("post", "/rules", async (c) => {
    const { id, effectiveFrom, ...input } = await body(c, createRuleSchema);
    return { type: "createRule", ruleId: id, input, effectiveFrom };
  });
  write("put", "/rules/:id", async (c) => {
    const { effectiveFrom, expectedVersion, ...input } = await body(c, updateRuleSchema);
    return { type: "updateRule", ruleId: c.req.param("id")!, input, effectiveFrom, expectedVersion };
  });
  write("post", "/rules/:id/retire", async (c) => {
    const b = await body(c, retireRuleSchema);
    return { type: "retireRule", ruleId: c.req.param("id")!, ...b };
  });

  // ---- Setup: catalog ----
  write("post", "/policy-types", async (c) => ({ type: "createPolicyType", ...(await body(c, createPolicyTypeSchema)) }));
  write("post", "/policies", async (c) => ({ type: "createPolicy", ...(await body(c, createPolicySchema)) }));
  write("post", "/groups", async (c) => ({ type: "createGroup", ...(await body(c, createGroupSchema)) }));

  write("post", "/groups/:id/members", async (c) => {
    const b = await body(c, addMemberSchema);
    return { type: "addGroupMember", groupId: c.req.param("id")!, employeeId: b.employeeId, from: b.from, to: b.to ?? null };
  });
  write("post", "/groups/:id/members/:employeeId/end", async (c) => {
    const { to } = await body(c, endMemberSchema);
    return { type: "endGroupMember", groupId: c.req.param("id")!, employeeId: c.req.param("employeeId")!, to };
  });

  api.post("/reconcile", (c) => c.json({ affected: engine.reconcileAll(actor(c)) }));

  // ---- Audit + change feed ----
  api.get("/audit", (c) => {
    const limit = intParam(c, "limit", 50, 1, 500);
    const before = c.req.query("before") ? intParam(c, "before", 0, 1, Number.MAX_SAFE_INTEGER) : Infinity;
    const type = c.req.query("type");
    const rows = store
      .listAudit({ employeeId: c.req.query("employeeId"), ruleId: c.req.query("ruleId"), limit: Number.MAX_SAFE_INTEGER })
      .filter((e) => e.seq < before && (!type || e.type.startsWith(type)));
    const items = rows.slice(0, limit);
    return c.json({ items, nextCursor: rows.length > limit ? String(items.at(-1)!.seq) : null });
  });
  api.get("/events", (c) =>
    c.json(queries.events(intParam(c, "after", 0, 0, Number.MAX_SAFE_INTEGER), intParam(c, "limit", 100, 1, 1000))),
  );

  return api;
}
