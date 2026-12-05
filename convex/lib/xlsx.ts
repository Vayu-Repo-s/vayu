// The .xlsx of a workbook report (feature 9, §7.21). Built from the same `Report` the in-app preview shows, so the
// file's rows and totals are the preview's, cell for cell. Unknown P&L stays an empty cell, labelled in the status
// column and the About tab; it's never written as 0.

import ExcelJS from "exceljs";
import type { Cell, Report } from "./workbooks";

const RUPEES = '"₹"#,##0.00;[Red]-"₹"#,##0.00';
export const ABOUT_SHEET = "About";

/** A file name for the download: "Vayu ORB Oct-Nov 2026-10-01 to 2026-11-30.xlsx", safe on every OS. */
export function xlsxFilename(r: Report) {
  const safe = r.title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${safe} ${r.fromDate} to ${r.toDate}.xlsx`;
}

/** The tab's name; an "About" the trader chose themselves is kept and ours is renamed. */
function aboutName(r: Report) {
  const taken = new Set(r.sheets.map((s) => s.name.toLowerCase()));
  for (const n of [ABOUT_SHEET, "About this report", "Vayu notes"]) if (!taken.has(n.toLowerCase())) return n;
  return "Vayu about";
}

export async function renderXlsx(r: Report): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Vayu";
  wb.created = new Date(r.generatedAt);
  wb.title = r.title;

  for (const s of r.sheets) {
    const ws = wb.addWorksheet(s.name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = s.columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: Math.min(60, Math.max(10, c.header.length + 2, c.type === "text" ? 18 : 12)),
    }));
    ws.getRow(1).font = { bold: true };
    const put = (cells: Cell[]) => ws.addRow(cells.map((v) => (v === null ? null : v)));
    for (const row of s.rows) put(row);
    if (s.totals) {
      const t = put(s.totals);
      t.font = { bold: true };
    }
    s.columns.forEach((c, i) => {
      if (c.type === "rupees") ws.getColumn(i + 1).numFmt = RUPEES;
    });
    if (s.truncated) ws.addRow([`Only the first ${s.rows.length} rows fit in this tab.`]);
  }

  const about = wb.addWorksheet(aboutName(r));
  about.columns = [{ width: 24 }, { width: 90 }];
  const rows: [string, string | number][] = [
    ["Report", r.title],
    ["Journal", r.journalName],
    ["Dates (IST)", `${r.fromDate} to ${r.toDate}`],
    ["Filters", r.filtersLabel],
    ["Trades opened", r.tradeCount],
    ["Fills", r.fillCount],
    ["Notes", r.noteCount],
    ["Realized P&L", r.realizedLabel],
    ["How P&L is worked out", r.pnlLabel],
    ["Made", new Date(r.generatedAt).toISOString()],
  ];
  if (r.truncated) rows.push(["Partial", "The period has more fills than one report loads, so P&L is partial."]);
  for (const c of r.caveats) rows.push(["Caveat", c]);
  for (const [k, v] of rows) about.addRow([k, v]);
  about.getColumn(1).font = { bold: true };

  return new Uint8Array(await wb.xlsx.writeBuffer());
}
