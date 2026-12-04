import { referencedGroups } from "../domain/conditions.js";
import type { AttributeName, Condition } from "../domain/types.js";
import type { Store } from "../store/store.js";
import { invalid } from "./errors.js";

const NUMERIC: AttributeName[] = ["tenureYears", "tenureMonths", "directReports"];
const BOOLEAN: AttributeName[] = ["isManager"];

/** Semantic checks zod cannot do: types per attribute, referenced groups exist. */
export function validateCondition(condition: Condition, store: Store): void {
  for (const groupId of referencedGroups(condition)) {
    if (!store.getGroup(groupId)) throw invalid(`Condition references unknown group "${groupId}"`);
  }
  walk(condition);
}

function walk(c: Condition): void {
  if ("all" in c) return c.all.forEach(walk);
  if ("any" in c) return c.any.forEach(walk);
  if ("not" in c) return walk(c.not);
  if (!("attr" in c)) return;

  const list = c.op === "in" || c.op === "notIn";
  if (list !== Array.isArray(c.value)) {
    throw invalid(`Operator "${c.op}" on ${c.attr} needs ${list ? "a list" : "a single value"}`);
  }
  const values = Array.isArray(c.value) ? c.value : [c.value];
  const ordering = ["gt", "gte", "lt", "lte"].includes(c.op);
  if (NUMERIC.includes(c.attr)) {
    if (!values.every((v) => typeof v === "number")) throw invalid(`${c.attr} compares against numbers`);
  } else if (BOOLEAN.includes(c.attr)) {
    if (ordering || !values.every((v) => typeof v === "boolean")) throw invalid(`${c.attr} supports eq/neq with true/false`);
  } else {
    if (ordering) throw invalid(`${c.attr} is text; use eq, neq, in or notIn`);
    if (!values.every((v) => typeof v === "string" || v === null)) throw invalid(`${c.attr} compares against text`);
  }
}

/** Manual rules are overrides for named people, so their condition must be an explicit id list. */
export function validateManual(condition: Condition): void {
  if (!("employeeIds" in condition) || condition.employeeIds.length === 0) {
    throw invalid('Manual rules must use a condition of the form { "employeeIds": [...] }');
  }
}
