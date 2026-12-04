import { describe, expect, it } from "vitest";
import { setup } from "./helpers.js";

const json = (body: unknown, method = "POST") => ({ method, headers: { "content-type": "application/json", "x-actor": "test" }, body: JSON.stringify(body) });

describe("API", () => {
  it("resolves a batch and reports unknown ids per id", async () => {
    const { app } = setup();
    const res = await app.request("/api/resolve", json({ employeeIds: ["e_bob", "e_nobody"], asOf: "2026-12-04" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results[0]).toMatchObject({ employeeId: "e_bob", status: "employed" });
    expect(body.results[1]).toEqual({ employeeId: "e_nobody", error: "not_found" });
  });

  it("returns not_employed for a date before the start date", async () => {
    const { app } = setup();
    const res = await app.request("/api/employees/e_judy/assignments?asOf=2026-12-04");
    expect(await res.json()).toMatchObject({ status: "not_employed" });
  });

  it.each([
    ["bad date", { employeeIds: ["e_bob"], asOf: "2026-02-30" }],
    ["empty batch", { employeeIds: [], asOf: "2026-12-04" }],
    ["oversized batch", { employeeIds: Array.from({ length: 501 }, (_, i) => `e_${i}`), asOf: "2026-12-04" }],
    ["unknown field", { employeeIds: ["e_bob"], asOf: "2026-12-04", extra: 1 }],
  ])("rejects %s with 400", async (_, payload) => {
    const { app } = setup();
    const res = await app.request("/api/resolve", json(payload));
    expect(res.status).toBe(400);
  });

  it("rejects non-JSON bodies", async () => {
    const { app } = setup();
    const res = await app.request("/api/resolve", { method: "POST", body: "nope" });
    expect(res.status).toBe(400);
  });

  const baseRule = { id: "r_new", name: "New", policyId: "app_github", effectiveFrom: "2027-01-01", condition: { always: true } };
  it.each([
    ["unknown group", { ...baseRule, condition: { inGroup: "g_missing" } }, "unknown group"],
    ["unknown policy", { ...baseRule, policyId: "nope" }, "Unknown policy"],
    ["manual without ids", { ...baseRule, kind: "manual" }, "Manual rules"],
    ["text value for tenure", { ...baseRule, condition: { attr: "tenureYears", op: "gte", value: "two" } }, "numbers"],
    ["ordering on text", { ...baseRule, condition: { attr: "state", op: "gt", value: "CA" } }, "text"],
    ["single value for in", { ...baseRule, condition: { attr: "state", op: "in", value: "CA" } }, "a list"],
  ])("rejects a rule with %s", async (_, payload, message) => {
    const { app } = setup();
    const res = await app.request("/api/rules", json(payload));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain(message);
  });

  it("creates a rule, then 409s on a duplicate id", async () => {
    const { app } = setup();
    const ok = await app.request("/api/rules", json({ ...baseRule, policyId: "st_monitor", condition: { attr: "department", op: "eq", value: "Sales" } }));
    expect(ok.status).toBe(201);
    const body = await ok.json();
    expect(body.event.type).toBe("rule.created");
    expect(body.affected.map((a: { employeeId: string }) => a.employeeId)).toEqual(["e_carol", "e_ivan"]);
    const dup = await app.request("/api/rules", json(baseRule));
    expect(dup.status).toBe(409);
  });

  it("previews a rule without saving it", async () => {
    const { app } = setup();
    const res = await app.request("/api/rules/preview", json({ ...baseRule, policyId: "st_monitor", condition: { attr: "department", op: "eq", value: "Sales" } }));
    expect((await res.json()).affected).toHaveLength(2);
    expect((await app.request("/api/rules/r_new")).status).toBe(404);
  });

  it("explains an assignment in plain language", async () => {
    const { app } = setup();
    const res = await app.request("/api/employees/e_frank/assignments/pay_schedule/explain?asOf=2026-12-04");
    const body = await res.json();
    expect(body.summary[0]).toContain('"Override: pay Frank monthly"');
    expect(body.summary[0]).toContain("manual override");
  });

  it("answers 'why does X have Y' after the fact through the audit log", async () => {
    const { app } = setup();
    await app.request("/api/employees/e_bob/attributes", json({ effectiveFrom: "2027-01-01", expectedVersion: 1, changes: { state: "NY" } }, "PATCH"));
    const audit = (await (await app.request("/api/audit?employeeId=e_bob&limit=5")).json()).items;
    const change = audit.find((e: { type: string }) => e.type === "employee.attributes_changed");
    expect(change).toMatchObject({ actor: "test" });
    expect(audit.some((e: { causeSeq?: number }) => e.causeSeq === change.seq)).toBe(true);
  });

  it("returns 404 for unknown employees and policy types", async () => {
    const { app } = setup();
    expect((await app.request("/api/employees/e_x/timeline")).status).toBe(404);
    expect((await app.request("/api/employees/e_bob/assignments/nope/explain")).status).toBe(404);
  });
});
