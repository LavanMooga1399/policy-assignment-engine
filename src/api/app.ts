import { Hono, type Context } from "hono";
import { z } from "zod";
import { AppError, invalid } from "../services/errors.js";
import type { Command, PolicyEngine } from "../services/engine.js";
import type { Store } from "../store/store.js";
import {
  addMemberSchema,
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
  if (!parsed.success) throw invalid("Invalid request body", z.treeifyError(parsed.error));
  return parsed.data;
}

function dateParam(c: Context, name: string, fallback: string): string {
  const v = c.req.query(name) ?? fallback;
  if (!isoDate.safeParse(v).success) throw invalid(`Query parameter "${name}" must be YYYY-MM-DD`);
  return v;
}

const actor = (c: Context) => c.req.header("x-actor") ?? "admin";

export function createApi(engine: PolicyEngine, store: Store, today: () => string): Hono {
  const api = new Hono();

  api.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
    }
    console.error(err);
    return c.json({ error: { code: "internal", message: "Internal error" } }, 500);
  });

  api.get("/health", (c) => c.json({ ok: true }));

  // ---- Catalog ----
  api.get("/policy-types", (c) => c.json(store.listPolicyTypes()));
  api.get("/policies", (c) => c.json(store.listPolicies()));
  api.get("/groups", (c) => c.json(store.listGroups()));

  // ---- Employees ----
  api.get("/employees", (c) => c.json(store.listEmployees()));
  api.get("/employees/:id", (c) => {
    const e = store.getEmployee(c.req.param("id"));
    if (!e) throw new AppError(404, "not_found", "Employee not found");
    return c.json(e);
  });

  // ---- Task 2: resolve ----
  api.post("/resolve", async (c) => {
    const { employeeIds, asOf } = await body(c, resolveSchema);
    return c.json({ asOf, results: engine.resolve(employeeIds, asOf) });
  });
  api.get("/employees/:id/assignments", (c) => {
    const asOf = dateParam(c, "asOf", today());
    const [result] = engine.resolve([c.req.param("id")], asOf);
    if ("error" in result) throw new AppError(404, "not_found", "Employee not found");
    return c.json(result);
  });
  api.get("/employees/:id/assignments/:typeKey/explain", (c) =>
    c.json(engine.explain(c.req.param("id"), c.req.param("typeKey"), dateParam(c, "asOf", today()))),
  );
  api.get("/employees/:id/timeline", (c) => c.json(engine.timeline(c.req.param("id"))));

  // ---- Task 3: changes (each has a /preview twin that commits nothing) ----
  const route = (path: string, build: (c: Context) => Promise<Command>, method: "post" | "put" | "patch" | "delete") => {
    api[method](path, async (c) => {
      const cmd = await build(c);
      const result = engine.execute(cmd, actor(c));
      return c.json(result, method === "post" ? 201 : 200);
    });
    api.post(`${path}/preview`, async (c) => c.json({ affected: engine.preview(await build(c), actor(c)) }));
  };

  route("/employees", async (c) => ({ type: "createEmployee", input: await body(c, createEmployeeSchema) }), "post");
  route(
    "/employees/:id/attributes",
    async (c) => {
      const b = await body(c, changeAttributesSchema);
      return { type: "changeAttributes", employeeId: c.req.param("id")!, changes: b.changes, effectiveFrom: b.effectiveFrom };
    },
    "patch",
  );

  api.get("/rules", (c) => c.json(store.listRuleVersions()));
  api.get("/rules/:id", (c) => {
    const history = store.ruleHistory(c.req.param("id"));
    if (history.length === 0) throw new AppError(404, "not_found", "Rule not found");
    return c.json({ ruleId: c.req.param("id"), versions: history });
  });
  route(
    "/rules",
    async (c) => {
      const { id, effectiveFrom, ...input } = await body(c, createRuleSchema);
      return { type: "createRule", ruleId: id, input, effectiveFrom };
    },
    "post",
  );
  route(
    "/rules/:id",
    async (c) => {
      const { effectiveFrom, ...input } = await body(c, updateRuleSchema);
      return { type: "updateRule", ruleId: c.req.param("id")!, input, effectiveFrom };
    },
    "put",
  );
  route(
    "/rules/:id/retire",
    async (c) => {
      const { effectiveFrom } = await body(c, retireRuleSchema);
      return { type: "retireRule", ruleId: c.req.param("id")!, effectiveFrom };
    },
    "post",
  );

  route(
    "/groups/:id/members",
    async (c) => {
      const b = await body(c, addMemberSchema);
      return { type: "addGroupMember", groupId: c.req.param("id")!, employeeId: b.employeeId, from: b.from, to: b.to ?? null };
    },
    "post",
  );
  route(
    "/groups/:id/members/:employeeId/end",
    async (c) => {
      const { to } = await body(c, endMemberSchema);
      return { type: "endGroupMember", groupId: c.req.param("id")!, employeeId: c.req.param("employeeId")!, to };
    },
    "post",
  );

  api.post("/reconcile", (c) => c.json({ affected: engine.reconcileAll(actor(c)) }));

  // ---- Audit ----
  api.get("/audit", (c) => {
    const limit = Number(c.req.query("limit") ?? 200);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw invalid("limit must be 1–1000");
    return c.json(store.listAudit({ employeeId: c.req.query("employeeId"), ruleId: c.req.query("ruleId"), limit }));
  });

  return api;
}
