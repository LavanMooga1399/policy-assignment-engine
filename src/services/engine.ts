import { evaluate } from "../domain/conditions.js";
import { buildContext, isEmployedOn } from "../domain/context.js";
import type { ISODate } from "../domain/dates.js";
import { buildTimeline, changePoints, diffTimelines, resolveOn } from "../domain/timeline.js";
import type {
  AssignmentChange,
  AuditEvent,
  Condition,
  EmployeeAttributes,
  EmployeeResolution,
  RuleEffect,
  RuleKind,
  RuleVersion,
} from "../domain/types.js";
import type { Store } from "../store/store.js";
import { invalid, notFound, AppError } from "./errors.js";
import { friendlyTrace, summarize } from "./explain.js";
import { validateCondition, validateManual } from "./validation.js";

export interface Clock {
  /** ISO timestamp, used for recordedAt / audit times. */
  now(): string;
}

export const systemClock: Clock = { now: () => new Date().toISOString() };

export interface RuleInput {
  name: string;
  description?: string;
  policyId: string;
  kind?: RuleKind;
  effect?: RuleEffect;
  priority?: number;
  condition: Condition;
}

export interface NewEmployeeInput {
  id: string;
  name: string;
  startDate: ISODate;
  attributes: EmployeeAttributes;
}

export interface EmployeeChanges {
  employeeId: string;
  changes: AssignmentChange[];
}

/** A change to the inputs. Previews and real writes run the same command, so a preview can't drift from reality. */
export type Command =
  | { type: "createRule"; ruleId: string; input: RuleInput; effectiveFrom: ISODate }
  | { type: "updateRule"; ruleId: string; input: RuleInput; effectiveFrom: ISODate; expectedVersion: number }
  | { type: "retireRule"; ruleId: string; effectiveFrom: ISODate; expectedVersion: number }
  | {
      type: "changeAttributes";
      employeeId: string;
      changes: Partial<EmployeeAttributes>;
      effectiveFrom: ISODate;
      expectedVersion: number;
    }
  | { type: "createEmployee"; input: NewEmployeeInput }
  | { type: "createGroup"; id: string; name: string }
  | {
      type: "createPolicyType";
      key: string;
      name: string;
      cardinality: "one" | "many";
      required: boolean;
      /** Optional fallback policy, created together with the type (only for "one" types). */
      defaultPolicy: { id: string; name: string } | null;
    }
  | { type: "createPolicy"; id: string; typeKey: string; name: string }
  | { type: "addGroupMember"; groupId: string; employeeId: string; from: ISODate; to: ISODate | null }
  | { type: "endGroupMember"; groupId: string; employeeId: string; to: ISODate };

export interface CommandResult {
  event: AuditEvent;
  affected: EmployeeChanges[];
  /** Non-blocking notes for the admin, e.g. a rule that ties with another one. */
  warnings: string[];
}

export class PolicyEngine {
  constructor(
    private store: Store,
    private clock: Clock = systemClock,
  ) {}

  // ---------------- Reads ----------------

  resolve(employeeIds: string[], asOf: ISODate): (EmployeeResolution | { employeeId: string; error: string })[] {
    const world = this.store.world();
    return employeeIds.map((id) => {
      const e = this.store.getEmployee(id);
      return e ? resolveOn(world, e, asOf) : { employeeId: id, error: "not_found" };
    });
  }

  explain(employeeId: string, typeKey: string, asOf: ISODate) {
    const employee = this.requireEmployee(employeeId);
    const type = this.store.getPolicyType(typeKey);
    if (!type) throw notFound("Policy type", typeKey);
    const res = resolveOn(this.store.world(), employee, asOf);
    if (res.status === "not_employed") {
      return { employeeId, typeKey, asOf, status: res.status, summary: [`${employee.name} is not employed on ${asOf}.`] };
    }
    const t = res.types.find((x) => x.typeKey === typeKey)!;
    const names = {
      group: (id: string) => this.store.getGroup(id)?.name ?? id,
      employee: (id: string) => this.store.getEmployee(id)?.name ?? id,
    };
    return {
      employeeId,
      typeKey,
      asOf,
      status: res.status,
      summary: summarize(employee.name, asOf, t),
      assigned: t.assigned.map((a) => {
        if (a.source.type === "default") return { ...a, conditionTrace: [] };
        const { ruleId, version } = a.source.rule;
        const rule = this.store.ruleHistory(ruleId).find((v) => v.version === version)!;
        return { ...a, conditionTrace: friendlyTrace(rule.condition, a.source.trace, names) };
      }),
      shadowed: t.shadowed,
      excluded: t.excluded,
      ruleHistory: t.assigned
        .flatMap((a) => (a.source.type === "default" ? [] : [a.source.rule.ruleId]))
        .map((ruleId) => ({ ruleId, versions: this.store.ruleHistory(ruleId) })),
    };
  }

  timeline(employeeId: string) {
    this.requireEmployee(employeeId);
    return this.store.getSegments(employeeId);
  }

  // ---------------- Writes ----------------

  /** Applies a command, reconciles affected employees, writes audit events. */
  execute(command: Command, actor: string): CommandResult {
    return runCommand(this.store, command, actor, this.clock);
  }

  /** Runs the command against a copy of the data and reports what would change. Nothing is saved. */
  preview(command: Command, actor: string): Omit<CommandResult, "event"> {
    const { affected, warnings } = runCommand(this.store.clone(), command, actor, this.clock);
    return { affected, warnings };
  }

  /** Recomputes and repairs stored timelines (startup, ops, or drift checks). Idempotent. */
  reconcileAll(actor: string): EmployeeChanges[] {
    return reconcile(this.store, this.store.listEmployees().map((e) => e.id), actor, this.clock, undefined);
  }

  private requireEmployee(id: string) {
    const e = this.store.getEmployee(id);
    if (!e) throw notFound("Employee", id);
    return e;
  }
}

// ---------------- Command handling ----------------

function runCommand(store: Store, command: Command, actor: string, clock: Clock): CommandResult {
  const { event, affectedIds, warnings = [] } = apply(store, command, actor, clock);
  const affected = reconcile(store, affectedIds, actor, clock, event.seq);
  return { event, affected, warnings };
}

/** Writes the change and returns the employees whose assignments may now differ. */
function apply(
  store: Store,
  command: Command,
  actor: string,
  clock: Clock,
): { event: AuditEvent; affectedIds: string[]; warnings?: string[] } {
  const now = clock.now();

  switch (command.type) {
    case "createRule":
    case "updateRule": {
      const history = store.ruleHistory(command.ruleId);
      if (command.type === "createRule" && history.length > 0) {
        throw new AppError(409, "conflict", `Rule "${command.ruleId}" already exists`);
      }
      if (command.type === "updateRule") {
        if (history.length === 0) throw notFound("Rule", command.ruleId);
        checkVersion("Rule", history.at(-1)!.version, command.expectedVersion);
      }
      const v = buildRuleVersion(store, command.ruleId, history.length + 1, command.input, command.effectiveFrom, now, actor);
      store.appendRuleVersion(v);
      const event = store.appendAudit({
        at: now,
        actor,
        type: command.type === "createRule" ? "rule.created" : "rule.updated",
        ruleId: v.ruleId,
        message: `${command.type === "createRule" ? "Created" : "Updated"} rule "${v.name}" (v${v.version}), effective ${v.validFrom}`,
        data: v,
      });
      return { event, affectedIds: couldBeAffectedByRule(store, v.ruleId, v.validFrom), warnings: ruleWarnings(store, v) };
    }

    case "retireRule": {
      const history = store.ruleHistory(command.ruleId);
      const last = history.at(-1);
      if (!last) throw notFound("Rule", command.ruleId);
      checkVersion("Rule", last.version, command.expectedVersion);
      if (last.status === "retired") throw new AppError(409, "conflict", `Rule "${last.name}" is already retired`);
      const v: RuleVersion = {
        ...last,
        version: last.version + 1,
        status: "retired",
        validFrom: command.effectiveFrom,
        recordedAt: now,
        recordedBy: actor,
      };
      store.appendRuleVersion(v);
      const event = store.appendAudit({
        at: now,
        actor,
        type: "rule.retired",
        ruleId: v.ruleId,
        message: `Retired rule "${v.name}" effective ${v.validFrom}`,
        data: v,
      });
      return { event, affectedIds: couldBeAffectedByRule(store, v.ruleId, v.validFrom) };
    }

    case "changeAttributes": {
      const e = store.getEmployee(command.employeeId);
      if (!e) throw notFound("Employee", command.employeeId);
      checkVersion("Employee", Math.max(...e.versions.map((v) => v.version)), command.expectedVersion);
      if (!isEmployedOn(e, command.effectiveFrom)) {
        throw invalid(`${e.name} is not employed on ${command.effectiveFrom}`);
      }
      if (command.changes.managerId) {
        if (command.changes.managerId === e.id) throw invalid("An employee cannot manage themselves");
        if (!store.getEmployee(command.changes.managerId)) throw notFound("Employee", command.changes.managerId);
      }
      // The new version inherits from the version in force on the effective date, so a future-dated
      // change does not wipe out an even later change.
      const base = [...e.versions].reverse().find((v) => v.from <= command.effectiveFrom)!;
      const oldManagers = e.versions.map((v) => v.attributes.managerId);
      const attributes = { ...base.attributes, ...command.changes };
      const version = Math.max(...e.versions.map((v) => v.version)) + 1;
      // Carry the change forward into later (future-dated) versions, except for fields a later
      // version changed itself: a department change today must not be lost by next month's move.
      for (const later of e.versions.filter((v) => v.from > command.effectiveFrom)) {
        for (const [k, value] of Object.entries(command.changes) as [keyof EmployeeAttributes, never][]) {
          if (later.attributes[k] === base.attributes[k]) later.attributes = { ...later.attributes, [k]: value };
        }
      }
      e.versions = [
        ...e.versions.filter((v) => v.from !== command.effectiveFrom),
        { version, from: command.effectiveFrom, attributes, recordedAt: now, recordedBy: actor },
      ].sort((a, b) => a.from.localeCompare(b.from));
      const event = store.appendAudit({
        at: now,
        actor,
        type: "employee.attributes_changed",
        employeeId: e.id,
        message: `Changed ${Object.keys(command.changes).join(", ")} for ${e.name}, effective ${command.effectiveFrom}`,
        data: { before: base.attributes, after: attributes, effectiveFrom: command.effectiveFrom },
      });
      // Managers' direct-report counts change too.
      const managers = [...oldManagers, attributes.managerId].filter((m): m is string => !!m);
      return { event, affectedIds: unique([e.id, ...managers]) };
    }

    case "createEmployee": {
      const { input } = command;
      if (store.getEmployee(input.id)) throw new AppError(409, "conflict", `Employee "${input.id}" already exists`);
      if (input.attributes.managerId && !store.getEmployee(input.attributes.managerId)) {
        throw notFound("Employee", input.attributes.managerId);
      }
      store.insertEmployee({
        id: input.id,
        name: input.name,
        startDate: input.startDate,
        endDate: null,
        versions: [{ version: 1, from: input.startDate, attributes: input.attributes, recordedAt: now, recordedBy: actor }],
      });
      const event = store.appendAudit({
        at: now,
        actor,
        type: "employee.created",
        employeeId: input.id,
        message: `Created employee ${input.name}, starting ${input.startDate}`,
        data: input,
      });
      return { event, affectedIds: unique([input.id, ...(input.attributes.managerId ? [input.attributes.managerId] : [])]) };
    }

    // Setup commands add catalog entries. Nothing references them yet, so no one is reconciled.
    // Defaults are fixed at creation: to change who gets what from a date, add a low-priority
    // "everyone" rule, which keeps history intact.
    case "createGroup": {
      if (store.getGroup(command.id)) throw new AppError(409, "conflict", `Group "${command.id}" already exists`);
      store.insertGroup({ id: command.id, name: command.name, members: [] });
      const event = store.appendAudit({ at: now, actor, type: "group.created", groupId: command.id, message: `Created group "${command.name}"`, data: command });
      return { event, affectedIds: [] };
    }

    case "createPolicyType": {
      if (store.getPolicyType(command.key)) throw new AppError(409, "conflict", `Policy type "${command.key}" already exists`);
      if (command.defaultPolicy && command.cardinality === "many") throw invalid("Only one-per-employee types can have a default policy");
      if (command.defaultPolicy && store.getPolicy(command.defaultPolicy.id)) {
        throw new AppError(409, "conflict", `Policy "${command.defaultPolicy.id}" already exists`);
      }
      store.insertPolicyType({
        key: command.key,
        name: command.name,
        cardinality: command.cardinality,
        required: command.required,
        defaultPolicyId: command.defaultPolicy?.id ?? null,
      });
      if (command.defaultPolicy) store.insertPolicy({ ...command.defaultPolicy, typeKey: command.key });
      const event = store.appendAudit({
        at: now,
        actor,
        type: "policy_type.created",
        message: `Created policy type "${command.name}" (${command.cardinality === "one" ? "one per employee" : "any number"})`,
        data: command,
      });
      // A required type, or one with a default, applies to everyone from now on.
      return { event, affectedIds: command.defaultPolicy || command.required ? store.listEmployees().map((e) => e.id) : [] };
    }

    case "createPolicy": {
      if (!store.getPolicyType(command.typeKey)) throw notFound("Policy type", command.typeKey);
      if (store.getPolicy(command.id)) throw new AppError(409, "conflict", `Policy "${command.id}" already exists`);
      store.insertPolicy({ id: command.id, typeKey: command.typeKey, name: command.name });
      const event = store.appendAudit({ at: now, actor, type: "policy.created", message: `Added policy "${command.name}"`, data: command });
      return { event, affectedIds: [] };
    }

    case "addGroupMember":
    case "endGroupMember": {
      const g = store.getGroup(command.groupId);
      if (!g) throw notFound("Group", command.groupId);
      if (!store.getEmployee(command.employeeId)) throw notFound("Employee", command.employeeId);
      if (command.type === "addGroupMember") {
        if (command.to && command.to <= command.from) throw invalid("Membership must end after it starts");
        const overlaps = g.members.some(
          (m) => m.employeeId === command.employeeId && (m.to === null || m.to > command.from) && (command.to === null || command.to > m.from),
        );
        if (overlaps) throw new AppError(409, "conflict", "Employee already has an overlapping membership in this group");
        g.members.push({ employeeId: command.employeeId, from: command.from, to: command.to });
      } else {
        const m = g.members.find((x) => x.employeeId === command.employeeId && x.from < command.to && (x.to === null || x.to > command.to));
        if (!m) throw notFound("Open membership for employee", command.employeeId);
        m.to = command.to;
      }
      const event = store.appendAudit({
        at: now,
        actor,
        type: command.type === "addGroupMember" ? "group.member_added" : "group.member_ended",
        employeeId: command.employeeId,
        groupId: g.id,
        message:
          command.type === "addGroupMember"
            ? `Added ${command.employeeId} to ${g.name} from ${command.from}`
            : `Ended ${command.employeeId}'s membership in ${g.name} on ${command.to}`,
        data: command,
      });
      return { event, affectedIds: [command.employeeId] };
    }
  }
}

function buildRuleVersion(
  store: Store,
  ruleId: string,
  version: number,
  input: RuleInput,
  validFrom: ISODate,
  now: string,
  actor: string,
): RuleVersion {
  if (!store.getPolicy(input.policyId)) throw invalid(`Unknown policy "${input.policyId}"`);
  validateCondition(input.condition, store);
  const kind = input.kind ?? "rule";
  if (kind === "manual") validateManual(input.condition);
  if ("employeeIds" in input.condition) {
    const unknown = input.condition.employeeIds.filter((id) => !store.getEmployee(id));
    if (unknown.length) throw invalid(`Unknown employee(s): ${unknown.join(", ")}`);
  }
  return {
    ruleId,
    version,
    status: "active",
    name: input.name,
    description: input.description ?? "",
    policyId: input.policyId,
    kind,
    effect: input.effect ?? "include",
    priority: input.priority ?? 0,
    condition: input.condition,
    validFrom,
    recordedAt: now,
    recordedBy: actor,
  };
}

/**
 * Recomputes each employee's timeline, diffs it against the stored one, saves it and logs every
 * difference. Running it twice changes nothing the second time.
 */
function reconcile(store: Store, employeeIds: string[], actor: string, clock: Clock, causeSeq: number | undefined): EmployeeChanges[] {
  const world = store.world();
  const results: EmployeeChanges[] = [];
  for (const id of unique(employeeIds).sort()) {
    const employee = store.getEmployee(id);
    if (!employee) continue;
    const next = buildTimeline(world, employee);
    const changes = diffTimelines(store.getSegments(id), next);
    if (changes.length === 0) continue;
    store.replaceSegments(id, next);
    const at = clock.now();
    for (const c of changes) {
      const seg = c.change === "updated" ? c.after : c.segment;
      const policy = store.getPolicy(seg.policyId)?.name ?? seg.policyId;
      store.appendAudit({
        at,
        actor,
        type: `assignment.${c.change}`,
        employeeId: id,
        causeSeq,
        message: describeChange(c, policy),
        data: c,
      });
    }
    results.push({ employeeId: id, changes });
  }
  return results;
}

/** Rejects a write based on a stale read (two admins editing the same thing). */
function checkVersion(what: string, current: number, expected: number): void {
  if (current !== expected) {
    throw new AppError(409, "stale_version", `${what} was changed by someone else (now v${current}, you edited v${expected}). Reload and try again.`, {
      currentVersion: current,
    });
  }
}

/**
 * Only employees that some version of this rule could match on or after `from` can see a different
 * result. Evaluating conditions at each employee's change points is far cheaper than rebuilding
 * every timeline, and it is exact: a condition's result can only flip at a change point.
 */
export function couldBeAffectedByRule(store: Store, ruleId: string, from: ISODate): string[] {
  const world = store.world();
  const conditions = store.ruleHistory(ruleId).map((v) => v.condition);
  return store
    .listEmployees()
    .filter((e) =>
      [from, ...changePoints(world, e)]
        .filter((d) => d >= from && isEmployedOn(e, d))
        .some((d) => {
          const ctx = buildContext(e, d, world.reportsIndex.get(e.id) ?? [], world.groups);
          return ctx !== null && conditions.some((c) => evaluate(c, ctx).result);
        }),
    )
    .map((e) => e.id);
}

/** Flags ties the admin should know about: same type, same kind and same priority. */
function ruleWarnings(store: Store, v: RuleVersion): string[] {
  const policy = store.getPolicy(v.policyId)!;
  const type = store.getPolicyType(policy.typeKey)!;
  if (type.cardinality !== "one" || v.effect !== "include") return [];
  const latest = new Map<string, RuleVersion>();
  for (const r of store.listRuleVersions()) {
    const cur = latest.get(r.ruleId);
    if (!cur || r.version > cur.version) latest.set(r.ruleId, r);
  }
  return [...latest.values()]
    .filter(
      (r) =>
        r.ruleId !== v.ruleId &&
        r.status === "active" &&
        r.effect === "include" &&
        r.kind === v.kind &&
        r.priority === v.priority &&
        store.getPolicy(r.policyId)?.typeKey === type.key &&
        r.policyId !== v.policyId,
    )
    .sort((a, b) => a.ruleId.localeCompare(b.ruleId))
    .map(
      (r) =>
        `Same priority (${v.priority}) as "${r.name}" for ${type.name}. If both match someone, the more specific rule wins, then the lower rule id. Consider a different priority.`,
    );
}

function describeChange(c: AssignmentChange, policy: string): string {
  const range = (s: { from: string; to: string | null }) => `${s.from} → ${s.to ?? "open-ended"}`;
  if (c.change === "added") return `Assigned "${policy}" (${range(c.segment)})`;
  if (c.change === "removed") return `Removed "${policy}" (was ${range(c.segment)})`;
  return `"${policy}" now runs ${range(c.after)} (was ${range(c.before)})`;
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
