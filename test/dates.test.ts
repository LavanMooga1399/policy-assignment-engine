import { describe, expect, it } from "vitest";
import { addMonths, completedMonths, completedYears, isISODate } from "../src/domain/dates.js";

describe("dates", () => {
  it("clamps month arithmetic to month end", () => {
    expect(addMonths("2025-01-31", 1)).toBe("2025-02-28");
    expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonths("2025-11-15", 2)).toBe("2026-01-15");
  });

  it("counts completed tenure, flipping exactly on the anniversary", () => {
    expect(completedYears("2025-02-10", "2027-02-09")).toBe(1);
    expect(completedYears("2025-02-10", "2027-02-10")).toBe(2);
    expect(completedMonths("2025-02-10", "2025-01-01")).toBe(0);
  });

  it("handles a Feb 29 start date", () => {
    expect(completedYears("2024-02-29", "2025-02-27")).toBe(0);
    expect(completedYears("2024-02-29", "2025-02-28")).toBe(1);
  });

  it("rejects impossible dates", () => {
    expect(isISODate("2026-02-30")).toBe(false);
    expect(isISODate("2026-13-01")).toBe(false);
    expect(isISODate("26-01-01")).toBe(false);
    expect(isISODate("2026-01-01")).toBe(true);
  });
});
