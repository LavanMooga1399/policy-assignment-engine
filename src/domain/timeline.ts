import { tenureThresholdsInMonths } from "./conditions.js";
import { buildContext } from "./context.js";
import { addMonths, type ISODate } from "./dates.js";
import { resolveEmployee } from "./resolver.js";
import type { AssignmentChange, AssignmentSegment, Employee, EmployeeResolution } from "./types.js";
import { rulesInForce, type World } from "./world.js";

export function resolveOn(world: World, employee: Employee, date: ISODate): EmployeeResolution {
  const ctx = buildContext(employee, date, world.employees, world.groups);
  return resolveEmployee(employee.id, date, ctx, {
    policyTypes: world.policyTypes,
    policies: world.policies,
    rules: rulesInForce(world.ruleVersions, date),
  });
}

/**
 * Every date on which this employee's resolution *could* change. Between two consecutive change
 * points every input is constant, so resolving once per point gives the exact timeline, including
 * future-dated changes and tenure anniversaries, with no daily job.
 */
export function changePoints(world: World, employee: Employee): ISODate[] {
  const points = new Set<ISODate>([employee.startDate]);
  if (employee.endDate) points.add(employee.endDate);
  for (const v of employee.versions) points.add(v.from);

  // Org-chart: direct-report counts change when a report joins, leaves or changes manager.
  for (const other of world.employees) {
    if (other.id === employee.id) continue;
    if (!other.versions.some((v) => v.attributes.managerId === employee.id)) continue;
    points.add(other.startDate);
    if (other.endDate) points.add(other.endDate);
    for (const v of other.versions) points.add(v.from);
  }

  for (const g of world.groups) {
    for (const m of g.members) {
      if (m.employeeId !== employee.id) continue;
      points.add(m.from);
      if (m.to) points.add(m.to);
    }
  }

  for (const r of world.ruleVersions) {
    points.add(r.validFrom);
    for (const months of tenureThresholdsInMonths(r.condition)) {
      points.add(addMonths(employee.startDate, months));
    }
  }

  return [...points]
    .filter((d) => d >= employee.startDate && (employee.endDate === null || d <= employee.endDate))
    .sort();
}

/** Builds the employee's full assignment timeline as merged half-open segments. */
export function buildTimeline(world: World, employee: Employee): AssignmentSegment[] {
  const done: AssignmentSegment[] = [];
  const open = new Map<string, AssignmentSegment>(); // key: typeKey|policyId

  for (const date of changePoints(world, employee)) {
    const res = resolveOn(world, employee, date);
    const active = new Set<string>();
    for (const t of res.types) for (const a of t.assigned) active.add(`${t.typeKey}|${a.policyId}`);

    for (const [key, seg] of open) {
      if (!active.has(key)) {
        done.push({ ...seg, to: date });
        open.delete(key);
      }
    }
    for (const key of [...active].sort()) {
      if (open.has(key)) continue;
      const [typeKey, policyId] = key.split("|");
      open.set(key, { employeeId: employee.id, typeKey, policyId, from: date, to: null });
    }
  }
  done.push(...open.values());
  return sortSegments(done);
}

export function sortSegments(segments: AssignmentSegment[]): AssignmentSegment[] {
  return segments.sort(
    (a, b) => a.typeKey.localeCompare(b.typeKey) || a.policyId.localeCompare(b.policyId) || a.from.localeCompare(b.from),
  );
}

/**
 * Diffs two timelines. Segments are matched on (type, policy, from); a matching segment whose end
 * moved is an "updated" change (e.g. a relocation now ends an open-ended policy).
 */
export function diffTimelines(before: AssignmentSegment[], after: AssignmentSegment[]): AssignmentChange[] {
  const key = (s: AssignmentSegment) => `${s.typeKey}|${s.policyId}|${s.from}`;
  const beforeMap = new Map(before.map((s) => [key(s), s]));
  const afterMap = new Map(after.map((s) => [key(s), s]));
  const changes: AssignmentChange[] = [];

  for (const [k, b] of beforeMap) {
    const a = afterMap.get(k);
    if (!a) changes.push({ change: "removed", segment: b });
    else if (a.to !== b.to) changes.push({ change: "updated", before: b, after: a });
  }
  for (const [k, a] of afterMap) {
    if (!beforeMap.has(k)) changes.push({ change: "added", segment: a });
  }
  const seg = (c: AssignmentChange) => (c.change === "updated" ? c.after : c.segment);
  return changes.sort((x, y) => key(seg(x)).localeCompare(key(seg(y))) || x.change.localeCompare(y.change));
}
