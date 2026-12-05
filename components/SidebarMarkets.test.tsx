import { describe, expect, it } from "vitest";
import {
  formatChange,
  formatCountdown,
  formatIstTime,
  formatOpening,
  segmentDetail,
} from "./SidebarMarkets";

// 2026-11-27 (Fri) 10:00 IST = 04:30 UTC.
const now = Date.UTC(2026, 10, 27, 4, 30);
const ist = (d: number, h: number, m: number) =>
  Date.UTC(2026, 10, d, h, m) - 330 * 60_000;
const base = {
  label: "Equity (NSE/BSE)",
  reason: null,
  holidayName: null,
  opensAt: null,
  preOpenAt: null,
  closesAt: null,
  sessionLabel: null,
};

describe("SidebarMarkets formatting", () => {
  it("formats IST times and countdowns", () => {
    expect(formatIstTime(ist(27, 15, 30))).toBe("3:30 PM");
    expect(formatCountdown(2 * 3_600_000 + 14 * 60_000)).toBe("2h 14m");
    expect(formatCountdown(-5)).toBe("<1m");
  });
  it("names the day of the next open", () => {
    expect(formatOpening(ist(27, 17, 0), now)).toBe("5:00 PM");
    expect(formatOpening(ist(28, 9, 0), now)).toBe("Tomorrow 9:00 AM");
    expect(formatOpening(ist(30, 9, 0), now)).toBe("Mon 9:00 AM");
  });
  it("describes each segment state", () => {
    expect(
      segmentDetail(
        { ...base, id: "equity", state: "open", closesAt: ist(27, 15, 30) },
        now,
      ),
    ).toBe("Closes 3:30 PM · 5h 30m");
    expect(
      segmentDetail(
        {
          ...base,
          id: "equity",
          state: "closed",
          reason: "weekend",
          preOpenAt: ist(30, 9, 0),
          opensAt: ist(30, 9, 15),
        },
        now,
      ),
    ).toBe("Pre-open Mon 9:00 AM");
    expect(
      segmentDetail(
        {
          ...base,
          id: "fno",
          state: "closed",
          reason: "holiday",
          holidayName: "Christmas",
          opensAt: ist(30, 9, 15),
        },
        now,
      ),
    ).toBe("Holiday: Christmas");
    expect(
      segmentDetail(
        {
          ...base,
          id: "commodity",
          state: "closed",
          reason: "before_open",
          opensAt: ist(27, 10, 30),
        },
        now,
      ),
    ).toBe("Opens 10:30 AM · 30m");
  });
  it("formats rate changes", () => {
    expect(formatChange(0.2331)).toBe("+0.23%");
    expect(formatChange(-0.1)).toBe("−0.10%");
    expect(formatChange(null)).toBeNull();
  });
});
