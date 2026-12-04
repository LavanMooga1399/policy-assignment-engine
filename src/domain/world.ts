import type { ISODate } from "./dates.js";
import type { Employee, Group, Policy, PolicyType, RuleVersion } from "./types.js";

/** Read-only view of everything resolution depends on. The store provides it; domain code never writes. */
export interface World {
  employees: readonly Employee[];
  groups: readonly Group[];
  policyTypes: readonly PolicyType[];
  policies: ReadonlyMap<string, Policy>;
  ruleVersions: readonly RuleVersion[];
  /** managerId → employees who report (or ever reported) to them. */
  reportsIndex: ReadonlyMap<string, readonly Employee[]>;
}

export function buildReportsIndex(employees: readonly Employee[]): Map<string, Employee[]> {
  const index = new Map<string, Employee[]>();
  for (const e of employees) {
    for (const managerId of new Set(e.versions.map((v) => v.attributes.managerId))) {
      if (!managerId) continue;
      index.set(managerId, [...(index.get(managerId) ?? []), e]);
    }
  }
  return index;
}

/** The version of each rule in force on `date`; retired rules are dropped. Sorted by rule id. */
export function rulesInForce(ruleVersions: readonly RuleVersion[], date: ISODate): RuleVersion[] {
  const best = new Map<string, RuleVersion>();
  for (const v of ruleVersions) {
    if (v.validFrom > date) continue;
    const cur = best.get(v.ruleId);
    if (!cur || v.validFrom > cur.validFrom || (v.validFrom === cur.validFrom && v.version > cur.version)) {
      best.set(v.ruleId, v);
    }
  }
  return [...best.values()]
    .filter((v) => v.status === "active")
    .sort((a, b) => (a.ruleId < b.ruleId ? -1 : 1));
}
