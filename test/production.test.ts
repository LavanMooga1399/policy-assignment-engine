import { describe, expect, it } from "vitest";
import { couldBeAffectedByRule } from "../src/services/engine.js";
import { setup } from "./helpers.js";

const json = (body: unknown, method = "POST", headers: Record<string, string> = {}) => ({
  method,
  headers: { "content-type": "application/json", "x-actor": "test", ...headers },
  body: JSON.stringify(body),
});

describe("concurrency & retries", () => {
  it("rejects a rule edit based on a stale version with 409 and the current version", async () => {
    const { app } = setup();
    const edit = { name: "Plus at 3y", policyId: "vac_plus", priority: 20, effectiveFrom: "2027-01-01", condition: { attr: "tenureYears", op: "gte", value: 3 } };
    expect((await app.request("/api/rules/r_vac_tenure", json({ ...edit, expectedVersion: 1 }, "PUT"))).status).toBe(200);
    const stale = await app.request("/api/rules/r_vac_tenure", json({ ...edit, expectedVersion: 1 }, "PUT"));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: "stale_version", details: { currentVersion: 2 } } });
  });

  it("rejects a stale employee edit", async () => {
    const { app } = setup();
    const change = { effectiveFrom: "2027-01-01", expectedVersion: 1, changes: { state: "NY" } };
    expect((await app.request("/api/employees/e_bob/attributes", json(change, "PATCH"))).status).toBe(200);
    expect((await app.request("/api/employees/e_bob/attributes", json({ ...change, changes: { state: "WA" } }, "PATCH"))).status).toBe(409);
  });

  it("refuses to retire an already retired rule", async () => {
    const { app } = setup();
    await app.request("/api/rules/r_app_oncall/retire", json({ effectiveFrom: "2027-01-01", expectedVersion: 1 }));
    const again = await app.request("/api/rules/r_app_oncall/retire", json({ effectiveFrom: "2027-02-01", expectedVersion: 2 }));
    expect(again.status).toBe(409);
  });

  it("replays a retried write with the same Idempotency-Key instead of applying it twice", async () => {
    const { app, store } = setup();
    const rule = { id: "r_retry", name: "Sales stipend", policyId: "st_monitor", effectiveFrom: "2027-01-01", condition: { attr: "department", op: "eq", value: "Sales" } };
    const first = await app.request("/api/rules", json(rule, "POST", { "idempotency-key": "k1" }));
    const auditAfterFirst = store.listAudit({ limit: 10_000 }).length;
    const second = await app.request("/api/rules", json(rule, "POST", { "idempotency-key": "k1" }));
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotent-replay")).toBe("true");
    expect(await second.json()).toEqual(await first.json());
    expect(store.listAudit({ limit: 10_000 }).length).toBe(auditAfterFirst);

    const reused = await app.request("/api/rules", json({ ...rule, name: "Other" }, "POST", { "idempotency-key": "k1" }));
    expect(reused.status).toBe(409);
  });
});

describe("rule impact & warnings", () => {
  it("only reconciles employees a rule could ever match", () => {
    const { store, engine } = setup();
    engine.execute(
      { type: "updateRule", ruleId: "r_app_sales", expectedVersion: 1, effectiveFrom: "2027-01-01",
        input: { name: "Sales gets Salesforce", policyId: "app_salesforce", condition: { attr: "department", op: "eq", value: "Sales" } } },
      "t",
    );
    expect(couldBeAffectedByRule(store, "r_app_sales", "2027-01-01")).toEqual(["e_carol", "e_ivan"]);
    // A future hire whose start date is after the change still counts.
    expect(couldBeAffectedByRule(store, "r_st_eng", "2027-01-01")).toContain("e_judy");
  });

  it("warns when a new rule ties on priority with another rule for a one-per-employee type", async () => {
    const { app } = setup();
    const res = await app.request("/api/rules/preview", json({ id: "r_tie", name: "Hourly monthly", policyId: "ps_monthly", priority: 10, effectiveFrom: "2027-01-01", condition: { attr: "payType", op: "eq", value: "hourly" } }));
    const body = await res.json();
    expect(body.warnings).toEqual([]);
    const tie = await app.request("/api/rules/preview", json({ id: "r_tie", name: "Hourly weekly", policyId: "ps_biweekly", priority: 10, effectiveFrom: "2027-01-01", condition: { attr: "payType", op: "eq", value: "hourly" } }));
    expect((await tie.json()).warnings[0]).toContain('"Non-US employees are paid monthly"');
  });

  it("rejects manual rules naming unknown employees", async () => {
    const { app } = setup();
    const res = await app.request("/api/rules", json({ id: "r_m", name: "M", kind: "manual", policyId: "ps_monthly", effectiveFrom: "2027-01-01", condition: { employeeIds: ["e_ghost"] } }));
    expect(res.status).toBe(400);
  });
});

describe("read models", () => {
  it("lists rules with plain-language conditions and match counts", async () => {
    const { app } = setup();
    const rules = await (await app.request("/api/rules?asOf=2026-12-04")).json();
    expect(rules.find((r: { ruleId: string }) => r.ruleId === "r_sick_ca")).toMatchObject({
      conditionText: "Country is US and State is CA",
      matchCount: 3,
      state: "active",
    });
    expect(rules.find((r: { ruleId: string }) => r.ruleId === "r_vac_exec").conditionText).toBe("Member of Executives");
  });

  it("explains conditions in admin language, with names instead of ids", async () => {
    const { app } = setup();
    const heidi = await (await app.request("/api/employees/e_heidi/assignments/time_off_vacation/explain?asOf=2026-12-04")).json();
    expect(heidi.assigned[0].conditionTrace).toEqual(["✓ Member of Executives"]);
    const bob = await (await app.request("/api/employees/e_bob/assignments/time_off_sick/explain?asOf=2026-12-04")).json();
    expect(bob.assigned[0].conditionTrace).toEqual(["✓ All of these are true", "  ✓ Country is US (actual: US)", "  ✓ State is CA (actual: CA)"]);
  });

  it("answers who holds a policy on a date", async () => {
    const { app } = setup();
    const holders = await (await app.request("/api/policies/app_pagerduty/holders?asOf=2026-12-04")).json();
    expect(holders.map((h: { employeeId: string }) => h.employeeId)).toEqual(["e_bob"]);
  });

  it("shows upcoming changes and starters in the overview", async () => {
    const { app } = setup();
    const o = await (await app.request("/api/overview?asOf=2026-12-04&days=90")).json();
    expect(o.upcoming).toContainEqual(expect.objectContaining({ employeeId: "e_bob", policyId: "vac_plus", change: "starts", date: "2027-02-10" }));
    expect(o.starters).toEqual([{ id: "e_judy", name: "Judy Chen", startDate: "2027-01-04" }]);
    expect(o.counts.employees).toBe(9);
  });

  it("pages and filters employees", async () => {
    const { app } = setup();
    const page1 = await (await app.request("/api/employees?limit=4")).json();
    expect(page1).toMatchObject({ total: 10, nextCursor: "4" });
    const eng = await (await app.request("/api/employees?department=Engineering&q=bob")).json();
    expect(eng.items.map((e: { id: string }) => e.id)).toEqual(["e_bob"]);
  });

  it("serves a change feed of assignment events after a cursor", async () => {
    const { app } = setup();
    const all = await (await app.request("/api/events?after=0&limit=1000")).json();
    await app.request("/api/employees/e_bob/attributes", json({ effectiveFrom: "2027-01-01", expectedVersion: 1, changes: { state: "NY" } }, "PATCH"));
    const next = await (await app.request(`/api/events?after=${all.nextCursor}`)).json();
    expect(next.items.map((e: { type: string }) => e.type)).toEqual(["assignment.updated", "assignment.updated", "assignment.added"]);
  });

  it("tags responses with a request id and returns JSON 404s for unknown routes", async () => {
    const { app } = setup();
    const res = await app.request("/api/nope", { headers: { "x-request-id": "abc" } });
    expect(res.status).toBe(404);
    expect(res.headers.get("x-request-id")).toBe("abc");
    expect((await res.json()).error.code).toBe("not_found");
  });
});
