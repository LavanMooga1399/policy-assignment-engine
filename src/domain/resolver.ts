import { evaluate, specificity } from "./conditions.js";
import type { EmployeeContext } from "./context.js";
import type {
  AssignedPolicy,
  EmployeeResolution,
  Policy,
  PolicyType,
  RuleRef,
  RuleVersion,
  ShadowedCandidate,
  TraceNode,
  TypeResolution,
} from "./types.js";

/** A rule version whose condition matched this employee on this date. */
interface Candidate {
  rule: RuleVersion;
  policy: Policy;
  trace: TraceNode;
  specificity: number;
}

/**
 * The one conflict order used everywhere. Negative = `a` wins.
 *   1. manual beats rule   2. higher priority   3. more specific condition   4. lower rule id
 * Step 4 makes the order total, so results never depend on input order.
 */
export function comparePrecedence(a: Candidate, b: Candidate): number {
  if (a.rule.kind !== b.rule.kind) return a.rule.kind === "manual" ? -1 : 1;
  if (a.rule.priority !== b.rule.priority) return b.rule.priority - a.rule.priority;
  if (a.specificity !== b.specificity) return b.specificity - a.specificity;
  return a.rule.ruleId < b.rule.ruleId ? -1 : a.rule.ruleId > b.rule.ruleId ? 1 : 0;
}

/** Human-readable reason `winner` beat `loser`, mirroring comparePrecedence. */
export function precedenceReason(winner: Candidate, loser: Candidate): string {
  const w = `"${winner.rule.name}"`;
  if (winner.rule.kind !== loser.rule.kind) return `${w} is a manual override`;
  if (winner.rule.priority !== loser.rule.priority)
    return `${w} has higher priority (${winner.rule.priority} > ${loser.rule.priority})`;
  if (winner.specificity !== loser.specificity)
    return `${w} is more specific (${winner.specificity} conditions > ${loser.specificity})`;
  return `same priority and specificity; ${w} wins the tie-break on rule id (${winner.rule.ruleId} < ${loser.rule.ruleId})`;
}

function ref(rule: RuleVersion): RuleRef {
  return { ruleId: rule.ruleId, version: rule.version, name: rule.name, kind: rule.kind, priority: rule.priority };
}

function shadow(c: Candidate, reason: string): ShadowedCandidate {
  return { policyId: c.policy.id, policyName: c.policy.name, rule: ref(c.rule), effect: c.rule.effect, reason };
}

export interface ResolveInputs {
  policyTypes: readonly PolicyType[];
  policies: ReadonlyMap<string, Policy>;
  /** Rule versions in force on the resolve date (retired ones already removed). */
  rules: readonly RuleVersion[];
}

/**
 * Resolves every policy type for one employee on one date. Pure: same inputs, same output.
 * `ctx = null` means the employee is not employed on that date.
 */
export function resolveEmployee(
  employeeId: string,
  asOf: string,
  ctx: EmployeeContext | null,
  inputs: ResolveInputs,
): EmployeeResolution {
  if (!ctx) return { employeeId, asOf, status: "not_employed", types: [], issues: [] };

  // 1. Evaluate every rule once.
  const matched: Candidate[] = [];
  for (const rule of inputs.rules) {
    const policy = inputs.policies.get(rule.policyId);
    if (!policy) continue; // validated on write; defensive only
    const trace = evaluate(rule.condition, ctx);
    if (trace.result) matched.push({ rule, policy, trace, specificity: specificity(rule.condition) });
  }
  matched.sort(comparePrecedence);

  // 2. Resolve each policy type independently, in a stable order.
  const types = [...inputs.policyTypes].sort((a, b) => a.key.localeCompare(b.key));
  const issues: string[] = [];
  const results: TypeResolution[] = types.map((type) => {
    const candidates = matched.filter((c) => c.policy.typeKey === type.key);
    const result = resolveType(type, candidates, inputs.policies);
    if (type.required && result.assigned.length === 0) {
      issues.push(
        type.defaultPolicyId
          ? `No ${type.name} policy applies: the default is excluded for this employee.`
          : `No ${type.name} policy applies and the type has no default.`,
      );
    }
    return result;
  });

  return { employeeId, asOf, status: "employed", types: results, issues };
}

function resolveType(type: PolicyType, candidates: Candidate[], policies: ReadonlyMap<string, Policy>): TypeResolution {
  const shadowed: ShadowedCandidate[] = [];
  const excluded: ShadowedCandidate[] = [];

  // a. Per policy, the highest-precedence matching rule decides include vs exclude.
  const deciding = new Map<string, Candidate>();
  for (const c of candidates) {
    const winner = deciding.get(c.policy.id);
    if (!winner) deciding.set(c.policy.id, c);
    else shadowed.push(shadow(c, precedenceReason(winner, c)));
  }

  const included: Candidate[] = [];
  for (const c of deciding.values()) {
    if (c.rule.effect === "include") included.push(c);
    else excluded.push(shadow(c, `excluded by "${c.rule.name}"`));
  }
  included.sort(comparePrecedence);

  // b. Cardinality: "one" keeps only the top include; the rest are shadowed.
  let kept = included;
  if (type.cardinality === "one" && included.length > 1) {
    const [winner, ...losers] = included;
    for (const l of losers) shadowed.push(shadow(l, `only one ${type.name} allowed; ${precedenceReason(winner, l)}`));
    kept = [winner];
  }

  const assigned: AssignedPolicy[] = kept.map((c) => ({
    policyId: c.policy.id,
    policyName: c.policy.name,
    source: { type: c.rule.kind, rule: ref(c.rule), trace: c.trace },
  }));

  // c. Default, unless a rule explicitly excluded it.
  const def = type.defaultPolicyId ? policies.get(type.defaultPolicyId) : undefined;
  if (assigned.length === 0 && def && !excluded.some((e) => e.policyId === def.id)) {
    assigned.push({ policyId: def.id, policyName: def.name, source: { type: "default" } });
  }

  assigned.sort((a, b) => a.policyId.localeCompare(b.policyId));
  return { typeKey: type.key, typeName: type.name, cardinality: type.cardinality, assigned, excluded, shadowed };
}
