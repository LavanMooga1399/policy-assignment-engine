import { buildReportsIndex, type World } from "../domain/world.js";
import type {
  AssignmentSegment,
  AuditEvent,
  Employee,
  Group,
  Policy,
  PolicyType,
  RuleVersion,
} from "../domain/types.js";

/** Plain, cloneable data. In production each array is a table (see docs/design/LLD.md). */
export interface StoreData {
  employees: Employee[];
  groups: Group[];
  policyTypes: PolicyType[];
  policies: Policy[];
  ruleVersions: RuleVersion[];
  /** Materialized assignment timeline per employee. */
  segments: Record<string, AssignmentSegment[]>;
  audit: AuditEvent[];
}

/**
 * In-memory repository. Methods map one-to-one onto the queries the Postgres design would run, so
 * swapping the implementation does not touch services or domain code.
 */
export class Store {
  constructor(private data: StoreData) {}

  /** A deep copy, used for previews ("what would happen if…") without touching real state. */
  clone(): Store {
    return new Store(structuredClone(this.data));
  }

  world(): World {
    return {
      employees: this.data.employees,
      groups: this.data.groups,
      policyTypes: this.data.policyTypes,
      policies: new Map(this.data.policies.map((p) => [p.id, p])),
      ruleVersions: this.data.ruleVersions,
      reportsIndex: buildReportsIndex(this.data.employees),
    };
  }

  // Employees
  listEmployees(): Employee[] {
    return [...this.data.employees].sort((a, b) => a.id.localeCompare(b.id));
  }
  getEmployee(id: string): Employee | undefined {
    return this.data.employees.find((e) => e.id === id);
  }
  insertEmployee(e: Employee): void {
    this.data.employees.push(e);
  }

  insertGroup(g: Group): void {
    this.data.groups.push(g);
  }
  insertPolicyType(t: PolicyType): void {
    this.data.policyTypes.push(t);
  }
  insertPolicy(p: Policy): void {
    this.data.policies.push(p);
  }

  // Groups
  listGroups(): Group[] {
    return this.data.groups;
  }
  getGroup(id: string): Group | undefined {
    return this.data.groups.find((g) => g.id === id);
  }

  // Policies
  listPolicyTypes(): PolicyType[] {
    return this.data.policyTypes;
  }
  getPolicyType(key: string): PolicyType | undefined {
    return this.data.policyTypes.find((t) => t.key === key);
  }
  listPolicies(): Policy[] {
    return this.data.policies;
  }
  getPolicy(id: string): Policy | undefined {
    return this.data.policies.find((p) => p.id === id);
  }

  // Rules (append-only)
  listRuleVersions(): RuleVersion[] {
    return this.data.ruleVersions;
  }
  ruleHistory(ruleId: string): RuleVersion[] {
    return this.data.ruleVersions.filter((v) => v.ruleId === ruleId).sort((a, b) => a.version - b.version);
  }
  appendRuleVersion(v: RuleVersion): void {
    this.data.ruleVersions.push(v);
  }

  // Materialized assignments
  getSegments(employeeId: string): AssignmentSegment[] {
    return this.data.segments[employeeId] ?? [];
  }
  replaceSegments(employeeId: string, segments: AssignmentSegment[]): void {
    this.data.segments[employeeId] = segments;
  }

  // Audit (append-only)
  appendAudit(event: Omit<AuditEvent, "seq">): AuditEvent {
    const full = { seq: this.data.audit.length + 1, ...event };
    this.data.audit.push(full);
    return full;
  }
  listAudit(filter: { employeeId?: string; ruleId?: string; limit?: number }): AuditEvent[] {
    const rows = this.data.audit.filter(
      (e) => (!filter.employeeId || e.employeeId === filter.employeeId) && (!filter.ruleId || e.ruleId === filter.ruleId),
    );
    return rows.slice(-(filter.limit ?? 200)).reverse();
  }
}
