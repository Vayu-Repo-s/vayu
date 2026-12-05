// 2026 trading holidays, from the exchanges' circulars:
// - NSE equity NSE/CMTR/71775 and F&O NSE/FAOP/71777 (both 12 Dec 2025; identical dates), plus the
//   15 Jan 2026 addendum (Maharashtra municipal corporation elections).
// - MCX 2026 holiday list: most festival holidays close only the morning session (evening opens 17:00).
// Cross-checked against several broker calendars on 2026-11-27, since nseindia.com blocks automated reads.
// Dates already past matter only for history; the remaining 2026 holiday is Christmas (both exchanges closed).
// Muhurat 2026 (Sun 8 Nov) has passed, so no special session is listed. Add 2027 when the circulars come out
// (usually mid-December) with internal.markets.setCalendar.

import type { CalendarEntry } from "./markets";

const NSE: [string, string][] = [
  ["2026-01-15", "Municipal Corporation Elections (Maharashtra)"],
  ["2026-01-26", "Republic Day"],
  ["2026-03-03", "Holi"],
  ["2026-03-26", "Shri Ram Navami"],
  ["2026-03-31", "Shri Mahavir Jayanti"],
  ["2026-04-03", "Good Friday"],
  ["2026-04-14", "Dr. Baba Saheb Ambedkar Jayanti"],
  ["2026-05-01", "Maharashtra Day"],
  ["2026-05-28", "Bakri Id"],
  ["2026-06-26", "Muharram"],
  ["2026-09-14", "Ganesh Chaturthi"],
  ["2026-10-02", "Mahatma Gandhi Jayanti"],
  ["2026-10-20", "Dussehra"],
  ["2026-11-10", "Diwali Balipratipada"],
  ["2026-11-24", "Guru Nanak Jayanti"],
  ["2026-12-25", "Christmas"],
];

/** MCX closes both sessions on these; on the other NSE holidays only the morning session is closed. */
const MCX_FULL = new Set(["2026-01-26", "2026-04-03", "2026-10-02", "2026-12-25"]);

export const CALENDAR_2026: { through: string; source: string; entries: CalendarEntry[] } = {
  through: "2026-12-31",
  source: "NSE circulars NSE/CMTR/71775 and NSE/FAOP/71777 (12 Dec 2025, amended 15 Jan 2026); MCX 2026 holiday list",
  entries: NSE.flatMap(([date, name]): CalendarEntry[] => [
    { date, segment: "equity", kind: "holiday", name, closed: "full" },
    { date, segment: "fno", kind: "holiday", name, closed: "full" },
    { date, segment: "commodity", kind: "holiday", name, closed: MCX_FULL.has(date) ? "full" : "morning" },
  ]),
};
