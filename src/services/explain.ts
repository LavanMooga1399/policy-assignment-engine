import type { TraceNode, TypeResolution } from "../domain/types.js";

/** Renders a condition trace as indented lines: "✓ state eq \"CA\" (actual: \"CA\")". */
export function traceLines(node: TraceNode, depth = 0): string[] {
  const line = `${"  ".repeat(depth)}${node.result ? "✓" : "✗"} ${node.text}`;
  return [line, ...(node.children ?? []).flatMap((c) => traceLines(c, depth + 1))];
}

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
