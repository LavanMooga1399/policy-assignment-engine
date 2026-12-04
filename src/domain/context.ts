import { completedMonths, inRange, type ISODate } from "./dates.js";
import type { AttributeName, Employee, EmployeeAttributes, Group, Scalar } from "./types.js";

/** Everything a condition can see about one employee on one date. */
export interface EmployeeContext {
  employeeId: string;
  asOf: ISODate;
  values: Record<AttributeName, Scalar>;
  groupIds: Set<string>;
}

export function isEmployedOn(employee: Employee, date: ISODate): boolean {
  return inRange(date, employee.startDate, employee.endDate);
}

/** The attribute version in force on `date`, or null if the employee is not employed then. */
export function attributesOn(employee: Employee, date: ISODate): EmployeeAttributes | null {
  if (!isEmployedOn(employee, date)) return null;
  let current: EmployeeAttributes | null = null;
  for (const v of employee.versions) {
    if (v.from <= date) current = v.attributes;
    else break;
  }
  return current;
}

/**
 * Builds the context for `employee` on `date`.
 * `possibleReports` = everyone who ever had this employee as manager (from the world's index), so
 * counting direct reports does not scan the whole company.
 */
export function buildContext(
  employee: Employee,
  date: ISODate,
  possibleReports: readonly Employee[],
  groups: readonly Group[],
): EmployeeContext | null {
  const attrs = attributesOn(employee, date);
  if (!attrs) return null;

  const directReports = possibleReports.filter(
    (other) => other.id !== employee.id && attributesOn(other, date)?.managerId === employee.id,
  ).length;
  const months = completedMonths(employee.startDate, date);

  const groupIds = new Set<string>();
  for (const g of groups) {
    if (g.members.some((m) => m.employeeId === employee.id && inRange(date, m.from, m.to))) {
      groupIds.add(g.id);
    }
  }

  return {
    employeeId: employee.id,
    asOf: date,
    values: {
      ...attrs,
      tenureMonths: months,
      tenureYears: Math.floor(months / 12),
      directReports,
      isManager: directReports > 0,
    },
    groupIds,
  };
}
