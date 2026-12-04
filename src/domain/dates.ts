/**
 * Business-date helpers. All dates are ISO `YYYY-MM-DD` strings in UTC with no time part.
 * ISO strings compare correctly with < and >, so most code never parses them.
 */
export type ISODate = string;

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isISODate(value: string): boolean {
  if (!ISO_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function parts(date: ISODate): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number);
  return [y, m, d];
}

function format(y: number, m: number, d: number): ISODate {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Adds calendar months, clamping to the end of the month (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: ISODate, months: number): ISODate {
  const [y, m, d] = parts(date);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return format(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function addYears(date: ISODate, years: number): ISODate {
  return addMonths(date, years * 12);
}

export function addDays(date: ISODate, days: number): ISODate {
  const t = new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Completed whole months from `start` to `asOf` (0 if asOf is before start). */
export function completedMonths(start: ISODate, asOf: ISODate): number {
  if (asOf < start) return 0;
  const [sy, sm] = parts(start);
  const [ay, am] = parts(asOf);
  let n = (ay - sy) * 12 + (am - sm);
  if (addMonths(start, n) > asOf) n -= 1;
  return Math.max(0, n);
}

export function completedYears(start: ISODate, asOf: ISODate): number {
  return Math.floor(completedMonths(start, asOf) / 12);
}

/** Half-open range check: from <= date < to (to = null means open-ended). */
export function inRange(date: ISODate, from: ISODate, to: ISODate | null): boolean {
  return from <= date && (to === null || date < to);
}

export function minDate(a: ISODate, b: ISODate): ISODate {
  return a < b ? a : b;
}
