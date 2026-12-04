import type {
  AssignmentChange,
  AssignmentSegment,
  AuditEvent,
  Condition,
  EmployeeAttributes,
  EmployeeResolution,
  Policy,
  PolicyType,
  RuleVersion,
  ShadowedCandidate,
  AssignedPolicy,
} from "../../src/domain/types";

export type { AssignmentChange, AssignmentSegment, AuditEvent, Condition, EmployeeAttributes, EmployeeResolution, Policy, PolicyType, RuleVersion };

export const ACTOR = "Maria Lopez (People Ops)";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown; idempotencyKey?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { "x-actor": ACTOR };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
  const res = await fetch(`/api${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, json?.error?.code ?? "error", json?.error?.message ?? `Request failed (${res.status})`, json?.error?.details);
  }
  return json as T;
}

// ---------- Response shapes ----------

export interface Meta {
  today: string;
  policyTypes: PolicyType[];
  policies: Policy[];
  groups: { id: string; name: string }[];
  departments: string[];
  employmentTypes: string[];
  payTypes: string[];
  employees: { id: string; name: string }[];
}

export type EmploymentStatus = "employed" | "not_started" | "terminated";

export interface EmployeeSummary {
  id: string;
  name: string;
  startDate: string;
  endDate: string | null;
  status: EmploymentStatus;
  version: number;
  attributes: EmployeeAttributes;
  managerName: string | null;
  tenureYears: number;
}

export interface EmployeeDetail extends EmployeeSummary {
  versions: { version: number; from: string; attributes: EmployeeAttributes; recordedAt: string; recordedBy: string }[];
  reports: { id: string; name: string }[];
  groups: { id: string; name: string }[];
}

export interface Page<T> {
  items: T[];
  total: number;
  nextCursor: string | null;
}

export interface EmployeeChanges {
  employeeId: string;
  changes: AssignmentChange[];
}

export interface CommandResult {
  event?: AuditEvent;
  affected: EmployeeChanges[];
  warnings: string[];
}

export interface Explanation {
  employeeId: string;
  typeKey: string;
  asOf: string;
  status: "employed" | "not_employed";
  summary: string[];
  assigned?: (AssignedPolicy & { conditionTrace: string[] })[];
  shadowed?: ShadowedCandidate[];
  excluded?: ShadowedCandidate[];
  ruleHistory?: { ruleId: string; versions: RuleVersion[] }[];
}

export interface RuleRow {
  ruleId: string;
  name: string;
  description: string;
  policyId: string;
  policyName: string;
  typeKey: string;
  typeName: string;
  cardinality: "one" | "many";
  kind: "rule" | "manual";
  effect: "include" | "exclude";
  priority: number;
  condition: Condition;
  conditionText: string;
  state: "active" | "scheduled" | "retiring" | "retired";
  version: number;
  latestVersion: number;
  validFrom: string;
  pendingChange: { version: number; validFrom: string; status: "active" | "retired" } | null;
  matchCount: number;
}

export interface Overview {
  asOf: string;
  until: string;
  counts: { employees: number; activeRules: number; policyTypes: number; policies: number };
  upcoming: { employeeId: string; employeeName: string; policyId: string; policyName: string; typeKey: string; date: string; change: "starts" | "ends" }[];
  starters: { id: string; name: string; startDate: string }[];
  issues: { employeeId: string; employeeName: string; message: string }[];
}

export interface PolicyCatalogType extends PolicyType {
  policies: (Policy & { isDefault: boolean; holderCount: number })[];
}

export interface Holder {
  employeeId: string;
  name: string;
  department: string;
  from: string;
  to: string | null;
}
