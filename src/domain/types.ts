import type { ISODate } from "./dates.js";

// ---------- Employees ----------

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contractor"] as const;
export const PAY_TYPES = ["salaried", "hourly"] as const;

export interface EmployeeAttributes {
  department: string;
  title: string;
  employmentType: (typeof EMPLOYMENT_TYPES)[number];
  payType: (typeof PAY_TYPES)[number];
  /** ISO 3166-1 alpha-2, e.g. "US" */
  country: string;
  /** Sub-division code, e.g. "CA"; null when not applicable */
  state: string | null;
  managerId: string | null;
}

/** One effective-dated version of an employee's attributes. Valid until the next version's `from`. */
export interface AttributeVersion {
  version: number;
  from: ISODate;
  attributes: EmployeeAttributes;
  recordedAt: string;
  recordedBy: string;
}

export interface Employee {
  id: string;
  name: string;
  startDate: ISODate;
  endDate: ISODate | null;
  /** Sorted by `from` ascending; the first version starts on `startDate`. */
  versions: AttributeVersion[];
}

// ---------- Groups ----------

export interface GroupMembership {
  employeeId: string;
  from: ISODate;
  to: ISODate | null;
}

export interface Group {
  id: string;
  name: string;
  members: GroupMembership[];
}

// ---------- Policies ----------

export type Cardinality = "one" | "many";

export interface PolicyType {
  key: string;
  name: string;
  cardinality: Cardinality;
  /** Assigned when no rule includes a policy of this type. */
  defaultPolicyId: string | null;
  /** If true and nothing resolves, the resolution reports an issue. */
  required: boolean;
}

export interface Policy {
  id: string;
  typeKey: string;
  name: string;
}

// ---------- Conditions (the rule DSL) ----------

/** Attributes a condition can test: stored attributes plus values derived on the resolve date. */
export const ATTRIBUTE_NAMES = [
  "department",
  "title",
  "employmentType",
  "payType",
  "country",
  "state",
  "managerId",
  "tenureYears",
  "tenureMonths",
  "directReports",
  "isManager",
] as const;
export type AttributeName = (typeof ATTRIBUTE_NAMES)[number];

export const OPERATORS = ["eq", "neq", "in", "notIn", "gt", "gte", "lt", "lte"] as const;
export type Operator = (typeof OPERATORS)[number];

export type Scalar = string | number | boolean | null;

export type Condition =
  | { always: true }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { attr: AttributeName; op: Operator; value: Scalar | Scalar[] }
  | { inGroup: string }
  | { employeeIds: string[] };

// ---------- Rules ----------

export type RuleKind = "rule" | "manual";
export type RuleEffect = "include" | "exclude";

/**
 * Rules are append-only: every edit writes a new version. The version active on a date is the one
 * with the latest `validFrom` on or before that date. A `retired` version ends the rule.
 */
export interface RuleVersion {
  ruleId: string;
  version: number;
  status: "active" | "retired";
  name: string;
  description: string;
  policyId: string;
  kind: RuleKind;
  effect: RuleEffect;
  /** Higher wins. Manual rules beat every non-manual rule regardless of priority. */
  priority: number;
  condition: Condition;
  validFrom: ISODate;
  recordedAt: string;
  recordedBy: string;
}

// ---------- Resolution output ----------

export interface TraceNode {
  text: string;
  result: boolean;
  children?: TraceNode[];
}

export interface RuleRef {
  ruleId: string;
  version: number;
  name: string;
  kind: RuleKind;
  priority: number;
}

export interface AssignedPolicy {
  policyId: string;
  policyName: string;
  source: { type: "rule" | "manual"; rule: RuleRef; trace: TraceNode } | { type: "default" };
}

export interface ShadowedCandidate {
  policyId: string;
  policyName: string;
  rule: RuleRef;
  effect: RuleEffect;
  reason: string;
}

export interface TypeResolution {
  typeKey: string;
  typeName: string;
  cardinality: Cardinality;
  assigned: AssignedPolicy[];
  /** Policies an exclude rule removed. */
  excluded: ShadowedCandidate[];
  /** Rules that matched but lost a conflict. */
  shadowed: ShadowedCandidate[];
}

export interface EmployeeResolution {
  employeeId: string;
  asOf: ISODate;
  status: "employed" | "not_employed";
  types: TypeResolution[];
  issues: string[];
}

// ---------- Materialized timeline ----------

/** A stored assignment: employee has `policyId` on [from, to). `to = null` means open-ended. */
export interface AssignmentSegment {
  employeeId: string;
  typeKey: string;
  policyId: string;
  from: ISODate;
  to: ISODate | null;
}

export type AssignmentChange =
  | { change: "added"; segment: AssignmentSegment }
  | { change: "removed"; segment: AssignmentSegment }
  | { change: "updated"; before: AssignmentSegment; after: AssignmentSegment };

// ---------- Audit ----------

export interface AuditEvent {
  seq: number;
  at: string;
  actor: string;
  type:
    | "rule.created"
    | "rule.updated"
    | "rule.retired"
    | "employee.created"
    | "employee.attributes_changed"
    | "group.created"
    | "group.member_added"
    | "policy_type.created"
    | "policy.created"
    | "group.member_ended"
    | "assignment.added"
    | "assignment.removed"
    | "assignment.updated";
  employeeId?: string;
  ruleId?: string;
  groupId?: string;
  /** For assignment events: the audit seq of the change that caused the reconcile. */
  causeSeq?: number;
  message: string;
  data: unknown;
}
