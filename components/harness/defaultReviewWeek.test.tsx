import { describe, expect, it } from "vitest";
import { defaultReviewWeek } from "@/lib/vayu";

// Must match the week api.sessions.openWeekReview opens without a date (backend.md §7.16).
describe("defaultReviewWeek", () => {
  it("is the week just ending on Saturday and Sunday", () => {
    expect(defaultReviewWeek("2026-11-28")).toBe("2026-11-23"); // Saturday
    expect(defaultReviewWeek("2026-11-29")).toBe("2026-11-23"); // Sunday
  });

  it("is last week from Monday to Friday", () => {
    expect(defaultReviewWeek("2026-11-30")).toBe("2026-11-23"); // Monday
    expect(defaultReviewWeek("2026-12-04")).toBe("2026-11-23"); // Friday
  });
});
