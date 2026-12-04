import type { Employee, EmployeeAttributes, Group, Policy, PolicyType, RuleVersion } from "../domain/types.js";
import { Store } from "./store.js";

/**
 * Sample company "Acme". Every rule pattern from the brief appears at least once:
 * attribute (employment/pay type), location, tenure, department, org chart, group, manual, exclude.
 * Notable people for the demo:
 *   e_bob   – crosses 2 years tenure on 2027-02-10 (vacation upgrade), on-call group member
 *   e_frank – contractor with a manual monthly pay override and Google Workspace excluded
 *   e_heidi – CEO in the Executives group: exec vacation beats tenure vacation (priority)
 *   e_judy  – future hire starting 2027-01-04 (onboarding preview)
 */
const SEEDED_AT = "2026-11-01T09:00:00.000Z";
const SEED = "seed";

const policyTypes: PolicyType[] = [
  { key: "pay_schedule", name: "Pay schedule", cardinality: "one", defaultPolicyId: "ps_biweekly", required: true },
  { key: "time_off_vacation", name: "Vacation", cardinality: "one", defaultPolicyId: "vac_standard", required: true },
  { key: "time_off_sick", name: "Sick leave", cardinality: "one", defaultPolicyId: "sick_standard", required: true },
  { key: "holiday_calendar", name: "Holiday calendar", cardinality: "one", defaultPolicyId: "hol_us", required: true },
  { key: "retirement_match", name: "401k match", cardinality: "one", defaultPolicyId: null, required: false },
  { key: "shift_policy", name: "Shift policy", cardinality: "one", defaultPolicyId: null, required: false },
  { key: "work_schedule", name: "Work schedule", cardinality: "one", defaultPolicyId: "ws_standard", required: true },
  { key: "health_plan", name: "Health plan", cardinality: "one", defaultPolicyId: null, required: false },
  { key: "app_access", name: "App access", cardinality: "many", defaultPolicyId: null, required: false },
  { key: "compliance_training", name: "Compliance training", cardinality: "many", defaultPolicyId: null, required: false },
  { key: "stipend", name: "Stipends", cardinality: "many", defaultPolicyId: null, required: false },
];

const policies: Policy[] = [
  { id: "ps_biweekly", typeKey: "pay_schedule", name: "Bi-weekly (US)" },
  { id: "ps_monthly", typeKey: "pay_schedule", name: "Monthly" },
  { id: "vac_standard", typeKey: "time_off_vacation", name: "Vacation – Standard (15 days)" },
  { id: "vac_plus", typeKey: "time_off_vacation", name: "Vacation – Plus (20 days, 2+ years)" },
  { id: "vac_exec", typeKey: "time_off_vacation", name: "Vacation – Executive (flexible)" },
  { id: "sick_standard", typeKey: "time_off_sick", name: "Sick – Standard" },
  { id: "sick_ca", typeKey: "time_off_sick", name: "Sick – California statutory" },
  { id: "hol_us", typeKey: "holiday_calendar", name: "US holidays" },
  { id: "hol_in", typeKey: "holiday_calendar", name: "India holidays" },
  { id: "hol_uk", typeKey: "holiday_calendar", name: "UK bank holidays" },
  { id: "match_3", typeKey: "retirement_match", name: "401k match 3%" },
  { id: "match_6", typeKey: "retirement_match", name: "401k match 6% (5+ years)" },
  { id: "shift_us_hourly", typeKey: "shift_policy", name: "US hourly overtime + clock-in" },
  { id: "ws_standard", typeKey: "work_schedule", name: "Mon–Fri, 9:00–17:00" },
  { id: "ws_support_shifts", typeKey: "work_schedule", name: "Support rotating shifts (24/5)" },
  { id: "hp_us_ppo", typeKey: "health_plan", name: "US medical – PPO" },
  { id: "hp_uk_private", typeKey: "health_plan", name: "UK private medical" },
  { id: "hp_in_group", typeKey: "health_plan", name: "India group health" },
  { id: "app_slack", typeKey: "app_access", name: "Slack" },
  { id: "app_gworkspace", typeKey: "app_access", name: "Google Workspace" },
  { id: "app_github", typeKey: "app_access", name: "GitHub" },
  { id: "app_aws", typeKey: "app_access", name: "AWS console" },
  { id: "app_salesforce", typeKey: "app_access", name: "Salesforce" },
  { id: "app_pagerduty", typeKey: "app_access", name: "PagerDuty" },
  { id: "tr_security", typeKey: "compliance_training", name: "Security awareness" },
  { id: "tr_harassment_mgr", typeKey: "compliance_training", name: "Harassment prevention for managers" },
  { id: "tr_ca_meal_break", typeKey: "compliance_training", name: "CA Meal Break policy" },
  { id: "st_monitor", typeKey: "stipend", name: "Monitor & keyboard stipend" },
];

function attrs(a: Partial<EmployeeAttributes> & Pick<EmployeeAttributes, "department" | "title" | "country">): EmployeeAttributes {
  return { employmentType: "full_time", payType: "salaried", state: null, managerId: null, ...a };
}

function employee(id: string, name: string, startDate: string, a: EmployeeAttributes, later: [string, Partial<EmployeeAttributes>][] = []): Employee {
  const versions = [{ version: 1, from: startDate, attributes: a, recordedAt: SEEDED_AT, recordedBy: SEED }];
  let current = a;
  later.forEach(([from, patch], i) => {
    current = { ...current, ...patch };
    versions.push({ version: i + 2, from, attributes: current, recordedAt: SEEDED_AT, recordedBy: SEED });
  });
  return { id, name, startDate, endDate: null, versions };
}

const employees: Employee[] = [
  employee("e_heidi", "Heidi Park", "2017-05-01", attrs({ department: "Executive", title: "CEO", country: "US", state: "CA" })),
  employee("e_grace", "Grace Liu", "2018-01-08", attrs({ department: "Finance", title: "CFO", country: "US", state: "NY", managerId: "e_heidi" })),
  employee("e_alice", "Alice Moreno", "2019-03-01", attrs({ department: "Engineering", title: "Engineering Manager", country: "US", state: "CA", managerId: "e_heidi" })),
  employee("e_bob", "Bob Okafor", "2025-02-10", attrs({ department: "Engineering", title: "Software Engineer", country: "US", state: "CA", managerId: "e_alice" })),
  employee("e_carol", "Carol Nguyen", "2021-06-15", attrs({ department: "Sales", title: "Sales Director", country: "US", state: "NY", managerId: "e_heidi" })),
  employee("e_dan", "Dan Kowalski", "2024-08-01", attrs({ department: "Support", title: "Support Specialist", country: "US", state: "TX", employmentType: "part_time", payType: "hourly", managerId: "e_carol" })),
  employee("e_erin", "Erin Iyer", "2022-01-10", attrs({ department: "Engineering", title: "Senior Engineer", country: "IN", managerId: "e_alice" })),
  employee("e_frank", "Frank Weber", "2025-09-01", attrs({ department: "Engineering", title: "Contract Engineer", country: "US", state: "WA", employmentType: "contractor", managerId: "e_alice" })),
  employee("e_ivan", "Ivan Petrov", "2023-04-03", attrs({ department: "Sales", title: "Account Executive", country: "GB", managerId: "e_carol" })),
  employee("e_judy", "Judy Chen", "2027-01-04", attrs({ department: "Engineering", title: "Software Engineer", country: "US", state: "CA", managerId: "e_alice" })),
];

const groups: Group[] = [
  {
    id: "g_exec",
    name: "Executives",
    members: [
      { employeeId: "e_heidi", from: "2017-05-01", to: null },
      { employeeId: "e_grace", from: "2018-01-08", to: null },
    ],
  },
  { id: "g_oncall", name: "On-call rotation", members: [{ employeeId: "e_bob", from: "2026-01-01", to: null }] },
];

type RuleSeed = Omit<RuleVersion, "version" | "status" | "recordedAt" | "recordedBy" | "description" | "kind" | "effect"> &
  Partial<Pick<RuleVersion, "kind" | "effect" | "description">>;

const R = (r: RuleSeed): RuleVersion => ({
  version: 1,
  status: "active",
  description: "",
  kind: "rule",
  effect: "include",
  recordedAt: SEEDED_AT,
  recordedBy: SEED,
  ...r,
});

const FROM = "2017-01-01";

const ruleVersions: RuleVersion[] = [
  // Pay schedule: location-based, plus a manual override.
  R({ ruleId: "r_pay_intl", name: "Non-US employees are paid monthly", policyId: "ps_monthly", priority: 10, validFrom: FROM,
      condition: { attr: "country", op: "neq", value: "US" } }),
  R({ ruleId: "r_pay_frank", name: "Override: pay Frank monthly", policyId: "ps_monthly", kind: "manual", priority: 0, validFrom: "2025-09-01",
      condition: { employeeIds: ["e_frank"] } }),

  // Vacation: tenure-based vs group-based; priority decides.
  R({ ruleId: "r_vac_tenure", name: "2+ years tenure get Vacation Plus", policyId: "vac_plus", priority: 20, validFrom: FROM,
      condition: { attr: "tenureYears", op: "gte", value: 2 } }),
  R({ ruleId: "r_vac_exec", name: "Executives get Executive vacation", policyId: "vac_exec", priority: 50, validFrom: FROM,
      condition: { inGroup: "g_exec" } }),

  // Sick leave: location-based.
  R({ ruleId: "r_sick_ca", name: "California statutory sick leave", policyId: "sick_ca", priority: 10, validFrom: FROM,
      condition: { all: [{ attr: "country", op: "eq", value: "US" }, { attr: "state", op: "eq", value: "CA" }] } }),

  // Holiday calendars by country.
  R({ ruleId: "r_hol_in", name: "India holiday calendar", policyId: "hol_in", priority: 10, validFrom: FROM,
      condition: { attr: "country", op: "eq", value: "IN" } }),
  R({ ruleId: "r_hol_uk", name: "UK holiday calendar", policyId: "hol_uk", priority: 10, validFrom: FROM,
      condition: { attr: "country", op: "eq", value: "GB" } }),

  // 401k: US full-time; tenure 5+ years gets the better match. Same priority: specificity decides.
  R({ ruleId: "r_401k_base", name: "US full-time 401k match 3%", policyId: "match_3", priority: 10, validFrom: FROM,
      condition: { all: [{ attr: "country", op: "eq", value: "US" }, { attr: "employmentType", op: "eq", value: "full_time" }] } }),
  R({ ruleId: "r_401k_tenure", name: "US full-time, 5+ years: 401k match 6%", policyId: "match_6", priority: 10, validFrom: FROM,
      condition: { all: [
        { attr: "country", op: "eq", value: "US" },
        { attr: "employmentType", op: "eq", value: "full_time" },
        { attr: "tenureYears", op: "gte", value: 5 },
      ] } }),

  // Shift policy: employment-type based.
  // Shift policy: employment-type based ("hourly US W-2 employees", i.e. not contractors).
  R({ ruleId: "r_shift_hourly", name: "Hourly US W-2 employees: overtime & clock-in", policyId: "shift_us_hourly", priority: 10, validFrom: FROM,
      condition: { all: [
        { attr: "country", op: "eq", value: "US" },
        { attr: "payType", op: "eq", value: "hourly" },
        { attr: "employmentType", op: "neq", value: "contractor" },
      ] } }),

  // Work schedule: department + pay type.
  R({ ruleId: "r_ws_support", name: "Hourly Support staff work rotating shifts", policyId: "ws_support_shifts", priority: 10, validFrom: FROM,
      condition: { all: [{ attr: "department", op: "eq", value: "Support" }, { attr: "payType", op: "eq", value: "hourly" }] } }),

  // Health plans: location + employment type (contractors are not eligible).
  R({ ruleId: "r_hp_us", name: "US employees: medical PPO", policyId: "hp_us_ppo", priority: 10, validFrom: FROM,
      condition: { all: [{ attr: "country", op: "eq", value: "US" }, { attr: "employmentType", op: "neq", value: "contractor" }] } }),
  R({ ruleId: "r_hp_uk", name: "UK employees: private medical", policyId: "hp_uk_private", priority: 10, validFrom: FROM,
      condition: { attr: "country", op: "eq", value: "GB" } }),
  R({ ruleId: "r_hp_in", name: "India employees: group health", policyId: "hp_in_group", priority: 10, validFrom: FROM,
      condition: { attr: "country", op: "eq", value: "IN" } }),

  // App access (many): baseline, department, group, and an exclude for contractors.
  R({ ruleId: "r_app_slack", name: "Everyone gets Slack", policyId: "app_slack", priority: 0, validFrom: FROM, condition: { always: true } }),
  R({ ruleId: "r_app_gws", name: "Everyone gets Google Workspace", policyId: "app_gworkspace", priority: 0, validFrom: FROM, condition: { always: true } }),
  R({ ruleId: "r_app_gws_contractors", name: "Contractors don't get Google Workspace", policyId: "app_gworkspace", effect: "exclude", priority: 10, validFrom: FROM,
      condition: { attr: "employmentType", op: "eq", value: "contractor" } }),
  R({ ruleId: "r_app_eng", name: "Engineering gets GitHub", policyId: "app_github", priority: 0, validFrom: FROM,
      condition: { attr: "department", op: "eq", value: "Engineering" } }),
  R({ ruleId: "r_app_aws", name: "Engineering employees get AWS", policyId: "app_aws", priority: 0, validFrom: FROM,
      condition: { all: [{ attr: "department", op: "eq", value: "Engineering" }, { attr: "employmentType", op: "neq", value: "contractor" }] } }),
  R({ ruleId: "r_app_sales", name: "Sales gets Salesforce", policyId: "app_salesforce", priority: 0, validFrom: FROM,
      condition: { attr: "department", op: "eq", value: "Sales" } }),
  R({ ruleId: "r_app_oncall", name: "On-call rotation gets PagerDuty", policyId: "app_pagerduty", priority: 0, validFrom: FROM,
      condition: { inGroup: "g_oncall" } }),

  // Trainings (many): everyone, org-chart, location.
  R({ ruleId: "r_tr_security", name: "Everyone: security training", policyId: "tr_security", priority: 0, validFrom: FROM, condition: { always: true } }),
  R({ ruleId: "r_tr_mgr", name: "Managers: harassment prevention", policyId: "tr_harassment_mgr", priority: 0, validFrom: FROM,
      condition: { attr: "isManager", op: "eq", value: true } }),
  R({ ruleId: "r_tr_ca", name: "California: CA Meal Break policy", policyId: "tr_ca_meal_break", priority: 0, validFrom: FROM,
      condition: { all: [{ attr: "country", op: "eq", value: "US" }, { attr: "state", op: "eq", value: "CA" }] } }),

  // Stipends (many): department-based.
  R({ ruleId: "r_st_eng", name: "Engineering: monitor & keyboard stipend", policyId: "st_monitor", priority: 0, validFrom: FROM,
      condition: { attr: "department", op: "eq", value: "Engineering" } }),
];

export function seedStore(): Store {
  return new Store(
    structuredClone({ employees, groups, policyTypes, policies, ruleVersions, segments: {}, audit: [] }),
  );
}
