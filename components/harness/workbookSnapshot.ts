import type { ICellData, IWorkbookData, IWorksheetData } from "@univerjs/presets";
import type { WorkbookView } from "./useWorkbook";

/** Preserve report values exactly, including blank unknowns and literal text. */
export function workbookSnapshot(report: Pick<WorkbookView["report"], "title" | "sheets">): Partial<IWorkbookData> {
  const sheets: IWorkbookData["sheets"] = {};
  const sheetOrder: string[] = [];
  report.sheets.forEach((sheet, index) => {
    const id = `report-tab-${index}`;
    sheetOrder.push(id);
    const cellData: IWorksheetData["cellData"] = {};
    const headers = sheet.columns.map((column) => column.header);
    const rows = [headers, ...sheet.rows];
    if (sheet.totals) rows.push(sheet.totals);
    rows.forEach((row, rowIndex) => {
      const cells: Record<number, ICellData> = {};
      row.forEach((value, columnIndex) => {
        if (value === null) return;
        const numeric = typeof value === "number";
        const total = Boolean(sheet.totals) && rowIndex === rows.length - 1;
        cells[columnIndex] = {
          v: value,
          // Explicit cell types keep notes beginning with "=" as literal strings.
          t: numeric ? 2 : 1,
          s: {
            bl: rowIndex === 0 || total ? 1 : 0,
            ...(numeric && sheet.columns[columnIndex]?.type === "rupees"
              ? { n: { pattern: '"₹"#,##0.00;[Red]-"₹"#,##0.00' } }
              : {}),
          },
        };
      });
      cellData[rowIndex] = cells;
    });
    sheets[id] = {
      id,
      name: sheet.name,
      rowCount: Math.max(30, rows.length),
      columnCount: Math.max(8, sheet.columns.length),
      defaultColumnWidth: 180,
      defaultRowHeight: 28,
      cellData,
      freeze: { xSplit: 0, ySplit: 1, startRow: 1, startColumn: -1 },
    };
  });
  return { id: "vayu-report", name: report.title, sheets, sheetOrder };
}
