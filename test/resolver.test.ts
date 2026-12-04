import { describe, expect, it } from "vitest";
import type { EmployeeContext } from "../src/domain/context.js";
import { resolveEmployee } from "../src/domain/resolver.js";
import type { Policy, PolicyType, RuleVersion } from "../src/domain/types.js";

const types: PolicyType[] = [
  { key: "pay", name: "Pay schedule", cardinality: "one", defaultPolicyId: "pay_default", required: true },
  { key: "apps", name: "App access", cardinality: "many", defaultPolicyId: null, required: false },
  { key: "bonus", name: "Bonus", cardinality: "one", defaultPolicyId: null, required: true },
];
const policies = new Map<string, Policy>(
  [
    { id: "pay_default", typeKey: "pay", name: "Default pay" },
    { id: "pay_a", typeKey: "pay", name: "Pay A" },
    { id: "pay_b", typeKey: "pay", name: "Pay B" },
    { id: "app_x", typeKey: "apps", name: "App X" },
    { id: "app_y", typeKey: "apps", name: "App Y" },
    { id: "bonus_a", typeKey: "bonus", name: "Bonus A" },
  ].map((p) => [p.id, p]),
);

const ctx: EmployeeContext = {
  employeeId: "e1",
  asOf: "2026-06-01",
  values: {
    department: "Eng", title: "SWE", employmentType: "full_time", payType: "salaried", country: "US", state: "CA",
    managerId: null, tenureYears: 3, tenureMonths: 40, directReports: 0, isManager: false,
  },
  groupIds: new Set(),
};

let n = 0;
function rule(p: Partial<RuleVersion> & Pick<RuleVersion, "ruleId" | "policyId">): RuleVersion {
  return {
    version: 1, status: "active", name: p.ruleId, description: "", kind: "rule", effect: "include", priority: 0,
    condition: { always: true }, validFrom: "2020-01-01", recordedAt: `t${n++}`, recordedBy: "test", ...p,
  };
}

const resolve = (rules: RuleVersion[]) => resolveEmployee("e1", "2026-06-01", ctx, { policyTypes: types, policies, rules });
const type = (r: ReturnType<typeof resolve>, key: string) => r.types.find((t) => t.typeKey === key)!;

describe("resolveEmployee", () => {
  it("never returns two policies for a cardinality-one type; higher priority wins", () => {
    const r = resolve([rule({ ruleId: "r1", policyId: "pay_a", priority: 5 }), rule({ ruleId: "r2", policyId: "pay_b", priority: 9 })]);
    expect(type(r, "pay").assigned.map((a) => a.policyId)).toEqual(["pay_b"]);
    expect(type(r, "pay").shadowed[0]).toMatchObject({ policyId: "pay_a", reason: expect.stringContaining("higher priority (9 > 5)") });
  });

  it("breaks equal priority by specificity, then by rule id", () => {
    const specific = rule({ ruleId: "r_z", policyId: "pay_a", condition: { all: [{ attr: "country", op: "eq", value: "US" }, { attr: "state", op: "eq", value: "CA" }] } });
    const broad = rule({ ruleId: "r_a", policyId: "pay_b", condition: { attr: "country", op: "eq", value: "US" } });
    expect(type(resolve([broad, specific]), "pay").assigned[0].policyId).toBe("pay_a");

    const tieA = rule({ ruleId: "r_1", policyId: "pay_a" });
    const tieB = rule({ ruleId: "r_2", policyId: "pay_b" });
    const res = type(resolve([tieB, tieA]), "pay");
    expect(res.assigned[0].policyId).toBe("pay_a");
    expect(res.shadowed[0].reason).toContain("tie-break on rule id");
  });

  it("manual overrides beat any priority", () => {
    const r = resolve([
      rule({ ruleId: "r_big", policyId: "pay_a", priority: 1000 }),
      rule({ ruleId: "r_man", policyId: "pay_b", kind: "manual", priority: -5, condition: { employeeIds: ["e1"] } }),
    ]);
    expect(type(r, "pay").assigned[0]).toMatchObject({ policyId: "pay_b", source: { type: "manual" } });
  });

  it("falls back to the default, and reports required types with nothing assigned", () => {
    const r = resolve([]);
    expect(type(r, "pay").assigned[0]).toMatchObject({ policyId: "pay_default", source: { type: "default" } });
    expect(type(r, "bonus").assigned).toEqual([]);
    expect(r.issues).toEqual(["No Bonus policy applies and the type has no default."]);
  });

  it("lets the higher-precedence rule decide between include and exclude", () => {
    const include = rule({ ruleId: "r_inc", policyId: "app_x", priority: 0 });
    const exclude = rule({ ruleId: "r_exc", policyId: "app_x", effect: "exclude", priority: 10 });
    const r1 = type(resolve([include, exclude, rule({ ruleId: "r_y", policyId: "app_y" })]), "apps");
    expect(r1.assigned.map((a) => a.policyId)).toEqual(["app_y"]);
    expect(r1.excluded[0]).toMatchObject({ policyId: "app_x", rule: { ruleId: "r_exc" } });

    const manualInclude = rule({ ruleId: "r_man", policyId: "app_x", kind: "manual", condition: { employeeIds: ["e1"] } });
    const r2 = type(resolve([exclude, manualInclude]), "apps");
    expect(r2.assigned.map((a) => a.policyId)).toEqual(["app_x"]);
  });

  it("does not fall back to a default that a rule excluded", () => {
    const r = resolve([rule({ ruleId: "r_exc", policyId: "pay_default", effect: "exclude" })]);
    expect(type(r, "pay").assigned).toEqual([]);
    expect(r.issues).toContain("No Pay schedule policy applies: the default is excluded for this employee.");
  });

  it("is deterministic regardless of rule order", () => {
    const rules = [
      rule({ ruleId: "r1", policyId: "pay_a" }), rule({ ruleId: "r2", policyId: "pay_b" }),
      rule({ ruleId: "r3", policyId: "app_y" }), rule({ ruleId: "r4", policyId: "app_x" }),
    ];
    const expected = JSON.stringify(resolve(rules));
    expect(JSON.stringify(resolve([...rules].reverse()))).toBe(expected);
    expect(JSON.stringify(resolve([rules[2], rules[0], rules[3], rules[1]]))).toBe(expected);
  });

  it("returns not_employed instead of failing when there is no context", () => {
    const r = resolveEmployee("e1", "2010-01-01", null, { policyTypes: types, policies, rules: [] });
    expect(r).toMatchObject({ status: "not_employed", types: [] });
  });

  it("explains every condition, including the ones that failed", () => {
    const r = resolve([rule({ ruleId: "r1", policyId: "pay_a", condition: { any: [{ attr: "state", op: "eq", value: "NY" }, { attr: "tenureYears", op: "gte", value: 2 }] } })]);
    const a = type(r, "pay").assigned[0];
    if (a.source.type === "default") throw new Error("expected rule source");
    expect(a.source.trace.children!.map((c) => [c.text, c.result])).toEqual([
      ['state eq "NY" (actual: "CA")', false],
      ["tenureYears gte 2 (actual: 3)", true],
    ]);
  });
});
