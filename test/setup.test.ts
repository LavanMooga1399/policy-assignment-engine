import { describe, expect, it } from "vitest";
import { assignedIds, setup } from "./helpers.js";

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json", "x-actor": "test" }, body: JSON.stringify(body) });

describe("initial setup: catalog and groups", () => {
  it("creates a one-per-employee type with a default, which everyone gets from then on", async () => {
    const { app, engine } = setup();
    const res = await app.request("/api/policy-types", json({ key: "commuter", name: "Commuter benefit", cardinality: "one", required: true, defaultPolicy: { id: "cm_none", name: "No commuter benefit" } }));
    expect(res.status).toBe(201);
    expect((await res.json()).event.type).toBe("policy_type.created");
    expect(assignedIds(engine.resolve(["e_bob"], "2026-12-04")[0], "commuter")).toEqual(["cm_none"]);
  });

  it("lets admins add policies and then target them with rules", async () => {
    const { app, engine } = setup();
    await app.request("/api/policy-types", json({ key: "commuter", name: "Commuter benefit", cardinality: "many" }));
    expect((await app.request("/api/policies", json({ id: "cm_transit", typeKey: "commuter", name: "Transit pass" }))).status).toBe(201);
    await app.request("/api/rules", json({ id: "r_ny_transit", name: "NY gets transit", policyId: "cm_transit", effectiveFrom: "2027-01-01", condition: { attr: "state", op: "eq", value: "NY" } }));
    expect(assignedIds(engine.resolve(["e_carol"], "2027-01-01")[0], "commuter")).toEqual(["cm_transit"]);
  });

  it("rejects a default on an any-number type, duplicates and unknown types", async () => {
    const { app } = setup();
    expect((await app.request("/api/policy-types", json({ key: "x", name: "X", cardinality: "many", defaultPolicy: { id: "x1", name: "X1" } }))).status).toBe(400);
    expect((await app.request("/api/policy-types", json({ key: "pay_schedule", name: "Dup", cardinality: "one" }))).status).toBe(409);
    expect((await app.request("/api/policies", json({ id: "p_new", typeKey: "nope", name: "P" }))).status).toBe(404);
  });

  it("starts group-based assignments at the later of membership start and hire date", async () => {
    const { app, store } = setup();
    expect((await app.request("/api/groups/g_oncall/members", json({ employeeId: "e_judy", from: "2026-12-10" }))).status).toBe(201);
    const pd = store.getSegments("e_judy").filter((s) => s.policyId === "app_pagerduty");
    expect(pd.map((s) => s.from)).toEqual(["2027-01-04"]);
  });

  it("creates a group and reconciles members as they join and leave", async () => {
    const { app, engine } = setup();
    expect((await app.request("/api/groups", json({ id: "g_new", name: "Hackathon crew" }))).status).toBe(201);
    await app.request("/api/rules", json({ id: "r_hack", name: "Crew gets AWS", policyId: "app_aws", effectiveFrom: "2026-01-01", condition: { inGroup: "g_new" } }));
    const add = await (await app.request("/api/groups/g_new/members", json({ employeeId: "e_carol", from: "2027-01-01" }))).json();
    expect(add.affected[0].changes[0]).toMatchObject({ change: "added", segment: { policyId: "app_aws", from: "2027-01-01", to: null } });
    await app.request("/api/groups/g_new/members/e_carol/end", json({ to: "2027-03-01" }));
    expect(assignedIds(engine.resolve(["e_carol"], "2027-02-01")[0], "app_access")).toContain("app_aws");
    expect(assignedIds(engine.resolve(["e_carol"], "2027-03-01")[0], "app_access")).not.toContain("app_aws");
  });

  it("covers every example type from the brief in the sample data", async () => {
    const { app } = setup();
    const keys = (await (await app.request("/api/policy-types")).json()).map((t: { key: string }) => t.key);
    for (const k of ["pay_schedule", "work_schedule", "shift_policy", "holiday_calendar", "health_plan", "retirement_match", "app_access", "compliance_training", "time_off_vacation", "time_off_sick"]) {
      expect(keys).toContain(k);
    }
  });
});
