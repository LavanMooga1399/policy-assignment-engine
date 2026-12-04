import type { EmployeeContext } from "./context.js";
import type { Condition, Operator, Scalar, TraceNode } from "./types.js";

/**
 * Evaluates a condition and returns a trace explaining each step, so any result can be shown to a
 * person ("state = CA ✓ (actual: CA)"). All children are evaluated (no short-circuit) so the trace
 * is complete; conditions are small, so this costs little.
 */
export function evaluate(condition: Condition, ctx: EmployeeContext): TraceNode {
  if ("always" in condition) return { text: "everyone", result: true };

  if ("all" in condition) {
    const children = condition.all.map((c) => evaluate(c, ctx));
    return { text: "all of", result: children.every((c) => c.result), children };
  }
  if ("any" in condition) {
    const children = condition.any.map((c) => evaluate(c, ctx));
    return { text: "any of", result: children.some((c) => c.result), children };
  }
  if ("not" in condition) {
    const child = evaluate(condition.not, ctx);
    return { text: "not", result: !child.result, children: [child] };
  }
  if ("inGroup" in condition) {
    const result = ctx.groupIds.has(condition.inGroup);
    return { text: `member of group ${condition.inGroup}`, result };
  }
  if ("employeeIds" in condition) {
    const result = condition.employeeIds.includes(ctx.employeeId);
    return { text: `employee is one of [${condition.employeeIds.join(", ")}]`, result };
  }

  const actual = ctx.values[condition.attr];
  const result = compare(actual, condition.op, condition.value);
  return {
    text: `${condition.attr} ${condition.op} ${show(condition.value)} (actual: ${show(actual)})`,
    result,
  };
}

function compare(actual: Scalar, op: Operator, expected: Scalar | Scalar[]): boolean {
  switch (op) {
    case "eq":
      return actual === expected;
    case "neq":
      return actual !== expected;
    case "in":
      return Array.isArray(expected) && expected.includes(actual);
    case "notIn":
      return Array.isArray(expected) && !expected.includes(actual);
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (typeof actual !== "number" || typeof expected !== "number") return false;
      if (op === "gt") return actual > expected;
      if (op === "gte") return actual >= expected;
      if (op === "lt") return actual < expected;
      return actual <= expected;
    }
    default:
      return false;
  }
}

function show(v: Scalar | Scalar[]): string {
  return Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(", ")}]` : JSON.stringify(v);
}

/** Number of leaf predicates: a rough "how targeted is this rule" score used as a tie-breaker. */
export function specificity(condition: Condition): number {
  if ("always" in condition) return 0;
  if ("all" in condition) return condition.all.reduce((n, c) => n + specificity(c), 0);
  if ("any" in condition) return Math.max(0, ...condition.any.map(specificity));
  if ("not" in condition) return specificity(condition.not);
  return 1;
}

/** Tenure thresholds (in months) a condition tests, used to find dates when a result can flip. */
export function tenureThresholdsInMonths(condition: Condition): number[] {
  if ("all" in condition) return condition.all.flatMap(tenureThresholdsInMonths);
  if ("any" in condition) return condition.any.flatMap(tenureThresholdsInMonths);
  if ("not" in condition) return tenureThresholdsInMonths(condition.not);
  if (!("attr" in condition)) return [];
  if (condition.attr !== "tenureYears" && condition.attr !== "tenureMonths") return [];
  const factor = condition.attr === "tenureYears" ? 12 : 1;
  const values = (Array.isArray(condition.value) ? condition.value : [condition.value]).filter(
    (v): v is number => typeof v === "number",
  );
  // A value can flip at n (gte/eq/lt) or n+1 (gt/lte/eq ends); include both.
  return values.flatMap((v) => [v * factor, (v + 1) * factor]);
}

/** Group ids a condition references, for validation and change routing. */
export function referencedGroups(condition: Condition): string[] {
  if ("all" in condition) return condition.all.flatMap(referencedGroups);
  if ("any" in condition) return condition.any.flatMap(referencedGroups);
  if ("not" in condition) return referencedGroups(condition.not);
  if ("inGroup" in condition) return [condition.inGroup];
  return [];
}
