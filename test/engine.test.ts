import { describe, expect, it } from "vitest";
import { assignedIds, setup, TODAY } from "./helpers.js";

describe("timeline & reconciliation", () => {
  it("puts a future tenure crossing in the timeline with no scheduled job", () => {
    const { engine } = setup();
    const vac = engine.timeline("e_bob").filter((s) => s.typeKey === "time_off_vacation");
    expect(vac).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ policyId: "vac_standard", from: "2025-02-10", to: "2027-02-10" }),
        expect.objectContaining({ policyId: "vac_plus", from: "2027-02-10", to: null }),
      ]),
    );
    expect(assignedIds(engine.resolve(["e_bob"], "2027-02-09")[0], "time_off_vacation")).toEqual(["vac_standard"]);
    expect(assignedIds(engine.resolve(["e_bob"], "2027-02-10")[0], "time_off_vacation")).toEqual(["vac_plus"]);
  });

  it("applies a future-dated relocation on its effective date and audits each change", () => {
    const { engine, store } = setup();
    const { event, affected } = engine.execute(
      { type: "changeAttributes", employeeId: "e_bob", changes: { state: "NY" }, effectiveFrom: "2027-01-01", expectedVersion: 1 },
      "hr@acme",
    );
    expect(assignedIds(engine.resolve(["e_bob"], "2026-12-31")[0], "time_off_sick")).toEqual(["sick_ca"]);
    expect(assignedIds(engine.resolve(["e_bob"], "2027-01-01")[0], "time_off_sick")).toEqual(["sick_standard"]);

    const bob = affected.find((a) => a.employeeId === "e_bob")!;
    expect(bob.changes).toContainEqual(
      expect.objectContaining({ change: "updated", after: expect.objectContaining({ policyId: "tr_ca_meal_break", to: "2027-01-01" }) }),
    );
    const caused = store.listAudit({ employeeId: "e_bob" }).filter((e) => e.causeSeq === event.seq);
    expect(caused.length).toBe(bob.changes.length);
  });

  it("is idempotent: reconciling twice changes nothing the second time", () => {
    const { engine, store } = setup();
    const before = store.listAudit({ limit: 1000 }).length;
    expect(engine.reconcileAll("ops")).toEqual([]);
    expect(store.listAudit({ limit: 1000 }).length).toBe(before);
  });

  it("previews exactly what executing would do, without saving anything", () => {
    const { engine, store } = setup();
    const cmd = { type: "changeAttributes" as const, employeeId: "e_erin", changes: { country: "US", state: "CA" }, effectiveFrom: TODAY, expectedVersion: 1 };
    const auditBefore = store.listAudit({ limit: 1000 }).length;
    const timelineBefore = JSON.stringify(engine.timeline("e_erin"));

    const preview = engine.preview(cmd, "hr").affected;
    expect(store.listAudit({ limit: 1000 }).length).toBe(auditBefore);
    expect(JSON.stringify(engine.timeline("e_erin"))).toBe(timelineBefore);

    expect(engine.execute(cmd, "hr").affected).toEqual(preview);
  });

  it("keeps old rule versions for past dates when a rule is edited", () => {
    const { engine } = setup();
    engine.execute(
      {
        type: "updateRule",
        ruleId: "r_vac_tenure",
        effectiveFrom: "2027-01-01",
        expectedVersion: 1,
        input: { name: "3+ years tenure get Vacation Plus", policyId: "vac_plus", priority: 20, condition: { attr: "tenureYears", op: "gte", value: 3 } },
      },
      "hr",
    );
    // Ivan (started 2023-04-03) has 3+ years either side of the edit, so only the version differs.
    const before = engine.explain("e_ivan", "time_off_vacation", "2026-12-31");
    const after = engine.explain("e_ivan", "time_off_vacation", "2027-01-01");
    expect(before.summary[0]).toContain("(v1");
    expect(after.summary[0]).toContain("(v2");
  });

  it("moves people off a policy when a rule is retired", () => {
    const { engine } = setup();
    engine.execute({ type: "retireRule", ruleId: "r_app_oncall", effectiveFrom: "2027-03-01", expectedVersion: 1 }, "it");
    expect(assignedIds(engine.resolve(["e_bob"], "2027-02-28")[0], "app_access")).toContain("app_pagerduty");
    expect(assignedIds(engine.resolve(["e_bob"], "2027-03-01")[0], "app_access")).not.toContain("app_pagerduty");
  });

  it("updates the manager when someone starts reporting to them (org-chart rules)", () => {
    const { engine } = setup();
    expect(assignedIds(engine.resolve(["e_erin"], "2027-02-01")[0], "compliance_training")).not.toContain("tr_harassment_mgr");
    const { affected } = engine.execute(
      { type: "changeAttributes", employeeId: "e_bob", changes: { managerId: "e_erin" }, effectiveFrom: "2027-02-01", expectedVersion: 1 },
      "hr",
    );
    expect(affected.map((a) => a.employeeId)).toContain("e_erin");
    expect(assignedIds(engine.resolve(["e_erin"], "2027-02-01")[0], "compliance_training")).toContain("tr_harassment_mgr");
  });

  it("carries a back-dated change into later versions unless they changed the same field", () => {
    const { engine, store } = setup();
    engine.execute({ type: "changeAttributes", employeeId: "e_bob", changes: { state: "NY" }, effectiveFrom: "2027-01-01", expectedVersion: 1 }, "hr");
    engine.execute({ type: "changeAttributes", employeeId: "e_bob", changes: { department: "Platform", state: "WA" }, effectiveFrom: TODAY, expectedVersion: 2 }, "hr");
    const last = store.getEmployee("e_bob")!.versions.at(-1)!;
    expect(last.from).toBe("2027-01-01");
    expect(last.attributes).toMatchObject({ department: "Platform", state: "NY" });
  });

  it("shows a new hire's policies before they start (onboarding preview)", () => {
    const { engine } = setup();
    const [preview] = engine.preview(
      {
        type: "createEmployee",
        input: {
          id: "e_new", name: "New Hire", startDate: "2027-02-01",
          attributes: { department: "Sales", title: "AE", employmentType: "full_time", payType: "salaried", country: "GB", state: null, managerId: "e_carol" },
        },
      },
      "hr",
    ).affected;
    const added = preview.changes.map((c) => (c.change === "added" ? c.segment.policyId : null));
    expect(added).toEqual(expect.arrayContaining(["ps_monthly", "hol_uk", "app_salesforce", "tr_security"]));
  });

  it("reports group membership changes as assignment changes", () => {
    const { engine } = setup();
    engine.execute({ type: "addGroupMember", groupId: "g_oncall", employeeId: "e_erin", from: "2027-01-01", to: "2027-04-01" }, "it");
    const pd = engine.timeline("e_erin").filter((s) => s.policyId === "app_pagerduty");
    expect(pd).toEqual([expect.objectContaining({ from: "2027-01-01", to: "2027-04-01" })]);
  });
});
