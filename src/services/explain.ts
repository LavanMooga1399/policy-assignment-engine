import type { Condition, TraceNode, TypeResolution } from "../domain/types.js";

/** Plain-language explanation for admins: why each policy is assigned and what lost. */
export function summarize(employeeName: string, asOf: string, t: TypeResolution): string[] {
  const lines: string[] = [];
  if (t.assigned.length === 0) lines.push(`${employeeName} has no ${t.typeName} policy on ${asOf}: no rule matched and there is no default.`);
  for (const a of t.assigned) {
    if (a.source.type === "default") {
      lines.push(`${employeeName} gets "${a.policyName}" on ${asOf} as the default: no rule assigns another ${t.typeName} policy.`);
    } else {
      const r = a.source.rule;
      const how = a.source.type === "manual" ? "manual override" : `rule, priority ${r.priority}`;
      lines.push(`${employeeName} gets "${a.policyName}" on ${asOf} from "${r.name}" (v${r.version}, ${how}).`);
    }
  }
  for (const e of t.excluded) lines.push(`"${e.policyName}" is withheld: ${e.reason}.`);
  for (const s of t.shadowed) {
    lines.push(`"${s.rule.name}" also matched (${s.effect} "${s.policyName}") but lost: ${s.reason}.`);
  }
  return lines;
}

const ATTR_LABELS: Record<string, string> = {
  department: "Department",
  title: "Title",
  employmentType: "Employment type",
  payType: "Pay type",
  country: "Country",
  state: "State",
  managerId: "Manager",
  tenureYears: "Tenure (years)",
  tenureMonths: "Tenure (months)",
  directReports: "Direct reports",
  isManager: "Is a manager",
};
const OP_LABELS: Record<string, string> = {
  eq: "is",
  neq: "is not",
  in: "is one of",
  notIn: "is not one of",
  gt: "is more than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
};

/** "State is CA and Country is US" — how a rule's condition reads to an admin. */
export function describeCondition(
  c: Condition,
  names: { group: (id: string) => string; employee: (id: string) => string },
  nested = false,
): string {
  const wrap = (s: string) => (nested ? `(${s})` : s);
  if ("always" in c) return "Everyone";
  if ("all" in c) return wrap(c.all.map((x) => describeCondition(x, names, true)).join(" and "));
  if ("any" in c) return wrap(c.any.map((x) => describeCondition(x, names, true)).join(" or "));
  if ("not" in c) return `not ${describeCondition(c.not, names, true)}`;
  if ("inGroup" in c) return `Member of ${names.group(c.inGroup)}`;
  if ("employeeIds" in c) return `Only ${c.employeeIds.map(names.employee).join(", ")}`;
  if (c.attr === "isManager") return c.value === (c.op === "eq") ? "Is a manager" : "Is not a manager";
  const v = Array.isArray(c.value) ? c.value.join(", ") : String(c.value);
  return `${ATTR_LABELS[c.attr]} ${OP_LABELS[c.op]} ${v}`;
}

type Names = { group: (id: string) => string; employee: (id: string) => string };

/**
 * The condition checklist in admin language: "✓ State is CA (actual: CA)". Walks the rule's
 * condition and its evaluation trace together; they always have the same shape.
 */
export function friendlyTrace(c: Condition, t: TraceNode, names: Names, depth = 0): string[] {
  const mark = `${"  ".repeat(depth)}${t.result ? "✓" : "✗"} `;
  const kids = t.children ?? [];
  if ("all" in c) return [mark + "All of these are true", ...c.all.flatMap((x, i) => friendlyTrace(x, kids[i], names, depth + 1))];
  if ("any" in c) return [mark + "At least one of these is true", ...c.any.flatMap((x, i) => friendlyTrace(x, kids[i], names, depth + 1))];
  if ("not" in c) return [mark + "This is not true", ...friendlyTrace(c.not, kids[0], names, depth + 1)];
  const actual = t.text.match(/\(actual: (.*)\)$/)?.[1];
  const shownActual = actual === undefined ? "" : ` (actual: ${prettyValue(actual, names)})`;
  return [mark + describeCondition(c, names) + shownActual];
}

function prettyValue(raw: string, names: Names): string {
  const v = raw.replace(/^"|"$/g, "");
  if (v === "null") return "none";
  return /^e_/.test(v) ? names.employee(v) : v;
}
