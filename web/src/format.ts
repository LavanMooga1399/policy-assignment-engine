import type { AssignmentChange } from "./api";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 2027-02-10 → "Feb 10, 2027" */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function fmtDateTime(iso: string): string {
  return `${fmtDate(iso)} · ${iso.slice(11, 16)} UTC`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export const EMPLOYMENT_LABEL: Record<string, string> = { full_time: "Full-time", part_time: "Part-time", contractor: "Contractor" };
export const PAY_LABEL: Record<string, string> = { salaried: "Salaried", hourly: "Hourly" };
export const COUNTRY_LABEL: Record<string, string> = { US: "United States", GB: "United Kingdom", IN: "India", CA: "Canada", DE: "Germany", FR: "France", AU: "Australia" };

export function location(a: { state: string | null; country: string }): string {
  return a.state ? `${a.state}, ${a.country}` : (COUNTRY_LABEL[a.country] ?? a.country);
}

export function tenure(years: number): string {
  return years < 1 ? "< 1 yr" : `${years} yr${years === 1 ? "" : "s"}`;
}

/** One assignment change in words an admin understands. */
export function describeChange(c: AssignmentChange, policyName: (id: string) => string): { tone: "add" | "remove" | "change"; text: string } {
  if (c.change === "added") {
    const s = c.segment;
    return { tone: "add", text: `Gets ${policyName(s.policyId)} from ${fmtDate(s.from)}${s.to ? ` until ${fmtDate(s.to)}` : ""}` };
  }
  if (c.change === "removed") {
    const s = c.segment;
    return { tone: "remove", text: `No longer gets ${policyName(s.policyId)} (was ${fmtDate(s.from)} → ${s.to ? fmtDate(s.to) : "ongoing"})` };
  }
  const name = policyName(c.after.policyId);
  if (c.before.to === null && c.after.to) return { tone: "remove", text: `${name} ends on ${fmtDate(c.after.to)}` };
  if (c.before.to && c.after.to === null) return { tone: "add", text: `${name} no longer ends (was ending ${fmtDate(c.before.to)})` };
  return { tone: "change", text: `${name} now ends ${fmtDate(c.after.to)} (was ${fmtDate(c.before.to)})` };
}

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}
