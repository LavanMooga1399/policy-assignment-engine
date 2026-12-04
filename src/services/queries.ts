import { evaluate } from "../domain/conditions.js";
import { attributesOn, buildContext } from "../domain/context.js";
import { addDays, completedYears, inRange, type ISODate } from "../domain/dates.js";
import { resolveOn } from "../domain/timeline.js";
import type { Employee, EmployeeAttributes, RuleVersion } from "../domain/types.js";
import type { Store } from "../store/store.js";
import { notFound } from "./errors.js";
import { describeCondition } from "./explain.js";

export type EmploymentStatus = "employed" | "not_started" | "terminated";

export interface EmployeeSummary {
  id: string;
  name: string;
  startDate: ISODate;
  endDate: ISODate | null;
  status: EmploymentStatus;
  version: number;
  attributes: EmployeeAttributes;
  managerName: string | null;
  tenureYears: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  nextCursor: string | null;
}

/** Read models for the admin app. Writes go through PolicyEngine; nothing here mutates. */
export class Queries {
  constructor(private store: Store) {}

  private names() {
    return {
      group: (id: string) => this.store.getGroup(id)?.name ?? id,
      employee: (id: string) => this.store.getEmployee(id)?.name ?? id,
    };
  }

  summary(e: Employee, asOf: ISODate): EmployeeSummary {
    const status: EmploymentStatus = asOf < e.startDate ? "not_started" : e.endDate && asOf >= e.endDate ? "terminated" : "employed";
    // Before the start date, show the attributes they will start with.
    const attributes = attributesOn(e, asOf) ?? (status === "not_started" ? e.versions[0].attributes : e.versions.at(-1)!.attributes);
    return {
      id: e.id,
      name: e.name,
      startDate: e.startDate,
      endDate: e.endDate,
      status,
      version: Math.max(...e.versions.map((v) => v.version)),
      attributes,
      managerName: attributes.managerId ? (this.store.getEmployee(attributes.managerId)?.name ?? null) : null,
      tenureYears: completedYears(e.startDate, asOf),
    };
  }

  employees(f: { asOf: ISODate; q?: string; department?: string; limit: number; cursor?: string }): Page<EmployeeSummary> {
    const q = f.q?.trim().toLowerCase();
    const all = this.store
      .listEmployees()
      .map((e) => this.summary(e, f.asOf))
      .filter((s) => !f.department || s.attributes.department === f.department)
      .filter(
        (s) =>
          !q ||
          [s.name, s.id, s.attributes.title, s.attributes.department, s.attributes.state ?? "", s.attributes.country].some((x) =>
            x.toLowerCase().includes(q),
          ),
      )
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const offset = Number(f.cursor ?? 0) || 0;
    const items = all.slice(offset, offset + f.limit);
    return { items, total: all.length, nextCursor: offset + f.limit < all.length ? String(offset + f.limit) : null };
  }

  employeeDetail(id: string, asOf: ISODate) {
    const e = this.store.getEmployee(id);
    if (!e) throw notFound("Employee", id);
    const world = this.store.world();
    const reports = (world.reportsIndex.get(id) ?? [])
      .filter((r) => attributesOn(r, asOf)?.managerId === id)
      .map((r) => ({ id: r.id, name: r.name }));
    const groups = this.store
      .listGroups()
      .filter((g) => g.members.some((m) => m.employeeId === id && inRange(asOf, m.from, m.to)))
      .map((g) => ({ id: g.id, name: g.name }));
    return { ...this.summary(e, asOf), versions: e.versions, reports, groups };
  }

  departments(): string[] {
    return [...new Set(this.store.listEmployees().flatMap((e) => e.versions.map((v) => v.attributes.department)))].sort();
  }

  /** One row per rule: its latest version, the version in force on `asOf`, and who it matches then. */
  rules(asOf: ISODate) {
    const world = this.store.world();
    const contexts = world.employees
      .map((e) => buildContext(e, asOf, world.reportsIndex.get(e.id) ?? [], world.groups))
      .filter((c) => c !== null);
    const byRule = new Map<string, RuleVersion[]>();
    for (const v of this.store.listRuleVersions()) byRule.set(v.ruleId, [...(byRule.get(v.ruleId) ?? []), v]);

    return [...byRule.entries()]
      .map(([ruleId, versions]) => {
        versions.sort((a, b) => a.version - b.version);
        const latest = versions.at(-1)!;
        const inForce = versions
          .filter((v) => v.validFrom <= asOf)
          .sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.version - b.version)
          .at(-1);
        const shown = inForce ?? latest;
        const policy = this.store.getPolicy(shown.policyId)!;
        const type = this.store.getPolicyType(policy.typeKey)!;
        const state = !inForce ? "scheduled" : inForce.status === "retired" ? "retired" : latest.status === "retired" ? "retiring" : "active";
        return {
          ruleId,
          name: shown.name,
          description: shown.description,
          policyId: policy.id,
          policyName: policy.name,
          typeKey: type.key,
          typeName: type.name,
          cardinality: type.cardinality,
          kind: shown.kind,
          effect: shown.effect,
          priority: shown.priority,
          condition: shown.condition,
          conditionText: describeCondition(shown.condition, this.names()),
          state,
          version: shown.version,
          latestVersion: latest.version,
          validFrom: shown.validFrom,
          pendingChange: latest.validFrom > asOf ? { version: latest.version, validFrom: latest.validFrom, status: latest.status } : null,
          matchCount: state === "active" || state === "retiring" ? contexts.filter((c) => evaluate(shown.condition, c).result).length : 0,
        };
      })
      .sort((a, b) => a.typeKey.localeCompare(b.typeKey) || b.priority - a.priority || a.ruleId.localeCompare(b.ruleId));
  }

  /** Reverse lookup from the materialized timeline: who holds each policy on `asOf`. */
  holders(policyId: string, asOf: ISODate) {
    const policy = this.store.getPolicy(policyId);
    if (!policy) throw notFound("Policy", policyId);
    return this.store
      .listEmployees()
      .flatMap((e) =>
        this.store
          .getSegments(e.id)
          .filter((s) => s.policyId === policyId && inRange(asOf, s.from, s.to))
          .map((s) => ({ employeeId: e.id, name: e.name, department: attributesOn(e, asOf)?.department ?? "", from: s.from, to: s.to })),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  policyCatalog(asOf: ISODate) {
    const counts = new Map<string, number>();
    for (const e of this.store.listEmployees()) {
      for (const s of this.store.getSegments(e.id)) {
        if (inRange(asOf, s.from, s.to)) counts.set(s.policyId, (counts.get(s.policyId) ?? 0) + 1);
      }
    }
    return this.store.listPolicyTypes().map((t) => ({
      ...t,
      policies: this.store
        .listPolicies()
        .filter((p) => p.typeKey === t.key)
        .map((p) => ({ ...p, isDefault: p.id === t.defaultPolicyId, holderCount: counts.get(p.id) ?? 0 })),
    }));
  }

  overview(asOf: ISODate, days: number) {
    const until = addDays(asOf, days);
    const employees = this.store.listEmployees();
    const upcoming = employees
      .flatMap((e) =>
        this.store.getSegments(e.id).flatMap((s) => {
          const policy = this.store.getPolicy(s.policyId)!;
          const base = { employeeId: e.id, employeeName: e.name, policyId: s.policyId, policyName: policy.name, typeKey: s.typeKey };
          const out = [];
          if (s.from > asOf && s.from <= until && s.from !== e.startDate) out.push({ ...base, date: s.from, change: "starts" as const });
          if (s.to && s.to > asOf && s.to <= until && s.to !== e.endDate) out.push({ ...base, date: s.to, change: "ends" as const });
          return out;
        }),
      )
      .sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName) || a.change.localeCompare(b.change));
    const starters = employees.filter((e) => e.startDate > asOf && e.startDate <= until).map((e) => ({ id: e.id, name: e.name, startDate: e.startDate }));
    const world = this.store.world();
    const issues = employees.flatMap((e) =>
      resolveOn(world, e, asOf).issues.map((message) => ({ employeeId: e.id, employeeName: e.name, message })),
    );
    const rules = this.rules(asOf);
    return {
      asOf,
      until,
      counts: {
        employees: employees.filter((e) => inRange(asOf, e.startDate, e.endDate)).length,
        activeRules: rules.filter((r) => r.state === "active" || r.state === "retiring").length,
        policyTypes: this.store.listPolicyTypes().length,
        policies: this.store.listPolicies().length,
      },
      upcoming: upcoming.slice(0, 100),
      starters,
      issues,
    };
  }

  /** Change feed for downstream systems (the outbox): assignment events after a cursor, oldest first. */
  events(after: number, limit: number) {
    const items = this.store
      .listAudit({ limit: Number.MAX_SAFE_INTEGER })
      .filter((e) => e.seq > after && e.type.startsWith("assignment."))
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit);
    return { items, nextCursor: items.length ? items.at(-1)!.seq : after };
  }
}
