// The text result of vayu_show_dashboard, for clients without MCP Apps (and for the model): a summary and a
// day-by-day table built from the same figures as the saved layout's cards. Realized P&L is FIFO, before charges,
// in INR; unknown P&L stays "unknown", never 0.

type PnlStatus = "complete" | "partial" | "unknown" | "none";

export type DashboardView = {
  journal: { id: string; name: string; status: "active" | "archived" };
  dashboard: { status: "none" | "provisioning" | "ready" | "failed"; dashboardId: string | null; lastEditedAt?: number | null; building?: boolean };
  pnl: {
    fromDate: string;
    toDate: string;
    period: string;
    today: string;
    clamped: boolean;
    rangeNote: string | null;
    realizedRupees: number | null;
    pnlStatus: PnlStatus;
    pnlLabel: string;
    unknownQuantity: number;
    winningCloses: number;
    losingCloses: number;
    chargesIncluded: false;
    days: { date: string; weekday: string; realizedRupees: number | null; pnlStatus: PnlStatus; pnlLabel: string; executions: number; stayedOut: boolean; isToday: boolean }[];
    byInstrument: { symbol: string; realizedRupees: number | null; pnlStatus: PnlStatus; pnlLabel: string }[];
    unknownPnl: { symbol: string; date: string; quantity: number; reason: string }[];
    assumptions: { symbol: string; date: string; note: string }[];
  };
  activity: {
    countingRuleText: string;
    totals: { tradesOpened: number; fills: number; closes: number; winningCloses: number; losingCloses: number };
    days: { date: string; tradesOpened: number; limit: number | null }[];
  };
  tradeLimit: { tracking: boolean; currentLimit: number | null; resultLabel: string; limitChangeNote: string | null };
};

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹ with sign, or the honest label when there's no number. */
export function money(rupees: number | null, status: PnlStatus): string {
  if (rupees === null) return status === "none" ? "—" : "unknown";
  const s = inr.format(Math.abs(rupees));
  const signed = rupees > 0 ? `+${s}` : rupees < 0 ? `−${s}` : s;
  return status === "partial" ? `${signed} (partial)` : signed;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function dashboardText(v: DashboardView, webUrl: string, hasView: boolean): string {
  const p = v.pnl;
  const lines: string[] = [];
  lines.push(`## ${v.journal.name}: ${p.fromDate} to ${p.toDate}`);
  if (v.journal.status === "archived") lines.push("_This journal is archived._");
  lines.push("");
  lines.push(`**Realized P&L (FIFO, before charges):** ${p.pnlLabel}.`);
  lines.push(`**Trades opened:** ${v.activity.totals.tradesOpened} (${plural(v.activity.totals.fills, "fill")}, ${plural(p.winningCloses, "winning close")}, ${plural(p.losingCloses, "losing close")}).`);
  lines.push(`**Trade limit:** ${v.tradeLimit.resultLabel}${v.tradeLimit.limitChangeNote ? ` ${v.tradeLimit.limitChangeNote}` : ""}`);
  if (p.rangeNote) lines.push(`_${p.rangeNote}_`);
  lines.push("");

  const opens = new Map(v.activity.days.map((d) => [d.date, d]));
  lines.push("| Day | Realized P&L | Trades opened | Limit | Fills |");
  lines.push("|---|---:|---:|---:|---:|");
  for (const d of p.days) {
    const a = opens.get(d.date);
    const day = `${d.weekday} ${d.date}${d.isToday ? " (today)" : ""}${d.stayedOut ? " · stayed out" : ""}`;
    lines.push(`| ${day} | ${money(d.realizedRupees, d.pnlStatus)} | ${a?.tradesOpened ?? 0} | ${a?.limit ?? "—"} | ${d.executions} |`);
  }

  if (p.unknownPnl.length) {
    lines.push("");
    lines.push("**P&L unknown for:**");
    for (const u of p.unknownPnl.slice(0, 10)) lines.push(`- ${cell(u.symbol)} on ${u.date}, qty ${u.quantity}: ${cell(u.reason)}`);
    if (p.unknownPnl.length > 10) lines.push(`- and ${p.unknownPnl.length - 10} more`);
  }
  if (p.assumptions.length) {
    lines.push("");
    lines.push("**Assumptions:**");
    for (const a of p.assumptions.slice(0, 5)) lines.push(`- ${cell(a.symbol)} on ${a.date}: ${cell(a.note)}`);
  }

  lines.push("");
  lines.push(dashboardNote(v, hasView));
  lines.push(`Open it in Vayu: ${webUrl}`);
  return lines.join("\n");
}

function dashboardNote(v: DashboardView, hasView: boolean): string {
  switch (v.dashboard.status) {
    case "ready":
      return hasView ? "The inline view includes access to your saved dashboard." : "Your saved dashboard is in the Vayu app.";
    case "provisioning":
      return "Your dashboard is still being built in Vayu. These figures are current.";
    case "failed":
      return "Your dashboard couldn't be built. Open Vayu to try again; these figures are current.";
    default:
      return "You haven't built a dashboard yet. Open Vayu's Dashboard to create one; these figures are current.";
  }
}

// ---- Tradebook import (feature 2) ----------------------------------------------

export type ImportView = {
  id: string;
  fileName: string | null;
  status: "processing" | "completed" | "failed";
  error: string | null;
  counts: { rows: number; inserted: number; updated: number; unchanged: number; duplicateRowsInFile: number; invalidRows: number; mergedEntries: number; questions: number };
  rowErrors: { rowNumber: number; message: string }[];
  tradingDates: string[];
  completedAt: number | null;
};

const ROW_FIX = "Fix it in the CSV (or export the tradebook again from Zerodha Console), then import the file again: fills already imported won't be added twice.";

/** What an import did, for the trader: added, already present, repeated and invalid rows with reasons. */
export function importText(imp: ImportView, journalName: string): string {
  const file = imp.fileName ? `**${cell(imp.fileName)}**` : "your tradebook";
  if (imp.status === "failed")
    return [
      `Nothing was imported from ${file} into ${journalName}.`,
      `**Reason:** ${imp.error ?? "the file couldn't be read."}`,
      "Download the tradebook CSV from Zerodha Console → Reports → Tradebook and try again.",
    ].join("\n");
  if (imp.status === "processing") return `${file} is still being imported into ${journalName}. Check again in a moment.`;

  const c = imp.counts;
  const present = c.unchanged + c.updated;
  const dates = imp.tradingDates.length ? ` (trades from ${imp.tradingDates[0]} to ${imp.tradingDates.at(-1)})` : "";
  const lines = [`### Imported ${file} into ${journalName}${dates}`, ""];
  lines.push(`- **Added:** ${plural(c.inserted, "new fill")}`);
  lines.push(
    `- **Already in your journal:** ${plural(present, "fill")}` +
      (c.updated ? ` (${c.updated} refreshed with Zerodha's values; your own corrections and notes are kept)` : ""),
  );
  if (c.duplicateRowsInFile) lines.push(`- **Repeated rows in the file:** ${c.duplicateRowsInFile}, skipped (same exchange and trade ID)`);
  lines.push(`- **Rows that need attention:** ${c.invalidRows}`);
  for (const e of imp.rowErrors.slice(0, 10)) lines.push(`  - Row ${e.rowNumber}: ${cell(e.message)}.`);
  if (imp.rowErrors.length > 10) lines.push(`  - and ${imp.rowErrors.length - 10} more rows`);
  if (c.invalidRows) lines.push(`  ${ROW_FIX}`);
  if (c.mergedEntries) lines.push(`- **Matched to trades you'd logged by hand:** ${c.mergedEntries}`);
  if (c.questions) lines.push(`- **Questions opened:** ${c.questions} (a logged trade could match more than one fill; answer them in Vayu)`);
  return lines.join("\n");
}
