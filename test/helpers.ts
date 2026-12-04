import { buildApp } from "../src/app.js";

export const TODAY = "2026-12-04";
export const fixedClock = { now: () => `${TODAY}T10:00:00.000Z` };

export function setup() {
  return buildApp({ clock: fixedClock });
}

export function assignedIds(result: unknown, typeKey: string): string[] {
  const r = result as { types: { typeKey: string; assigned: { policyId: string }[] }[] };
  return r.types.find((t) => t.typeKey === typeKey)!.assigned.map((a) => a.policyId);
}
