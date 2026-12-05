// Feature 3: one-line trade and day notes. Shapes returned by the noteSave / noteCorrect / notesGet bridge ops
// (convex/mcpNotes.ts) and the text the model reads. The trader's words are quoted exactly as saved.

export type NoteKind = "trade" | "day" | "stayed_out";

export type Note = {
  id: string;
  kind: NoteKind;
  tradingDate: string;
  text: string;
  executionIds: string[];
  source: string;
  createdAt: number;
  updatedAt: number;
};

export type DayTrade = {
  executionId: string;
  number: number;
  symbol: string;
  side: "long" | "short";
  entryTime: string | null;
  quantity: number;
  status: string;
  pnlLabel: string;
  hasNote: boolean;
  label: string;
  numberInSymbol?: number | null;
};

type Journal = { id: string; name: string };

export type NeedsChoice = { status: "needs_choice"; date: string; dayLabel: string; reason: string; candidates: DayTrade[] };

export type SaveResult =
  | NeedsChoice
  | {
      status: "saved" | "already_saved";
      journal: Journal;
      date: string;
      dayLabel: string;
      note: Note;
      trade: DayTrade | null;
      tradesThatDay: number;
      warnings: string[];
    };

export type CorrectResult =
  | NeedsChoice
  | { status: "corrected"; journal: Journal; date: string; dayLabel: string; note: Note; previous: { text: string; date: string }; trade: DayTrade | null };

export type Fill = { executionId: string; symbol: string; side: "buy" | "sell"; quantity: number; time: string | null };

export type NotesResult = {
  journal: Journal;
  fromDate: string;
  toDate: string;
  symbol: string | null;
  today: string;
  days: { date: string; dayLabel: string; tradesThatDay: number; dayNotes: Note[]; tradeNotes: { note: Note; trade: DayTrade | null; fills: Fill[] }[] }[];
  truncated: boolean;
};

const quote = (s: string) => `“${s.trim()}”`;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const kindLabel = (k: NoteKind) => (k === "stayed_out" ? "stayed-out note" : k === "day" ? "day note" : "trade note");

function tradeLine(t: DayTrade) {
  const place = `trade ${t.number} of the day`;
  return `${t.symbol} ${t.side} ×${t.quantity}, entered ${t.entryTime ? `${t.entryTime} IST` : "at an unrecorded time"} (${place}), ${t.pnlLabel}`;
}

export function choiceText(r: NeedsChoice, tool: string) {
  const lines = [`Nothing was saved yet. ${r.reason}`];
  if (r.candidates.length) {
    lines.push("");
    r.candidates.forEach((c, i) => lines.push(`${i + 1}. ${tradeLine(c)}${c.hasNote ? ", already has a note" : ""} — executionId \`${c.executionId}\``));
    lines.push("", `Ask the trader which trade they meant, then call ${tool} again with that executionId.`);
  }
  return lines.join("\n");
}

export function saveText(r: Exclude<SaveResult, NeedsChoice>) {
  const where = r.trade
    ? `on this ${r.dayLabel} trade: ${tradeLine(r.trade)}${r.trade.numberInSymbol ? ` (the ${ordinal(r.trade.numberInSymbol)} that matches the symbol given)` : ""}`
    : `for ${r.dayLabel}${r.tradesThatDay === 0 ? " (no trades that day)" : ""}`;
  const head =
    r.status === "already_saved"
      ? `This ${kindLabel(r.note.kind)} was already saved in **${r.journal.name}** ${where}. No copy was made.`
      : `Saved a ${kindLabel(r.note.kind)} in **${r.journal.name}** ${where}.`;
  const lines = [head, `> ${quote(r.note.text)}`, `noteId \`${r.note.id}\``];
  if (r.warnings.includes("trades_logged_that_day"))
    lines.push(`Note: the journal has ${r.tradesThatDay} fill${r.tradesThatDay === 1 ? "" : "s"} on ${r.dayLabel}, so check with the trader that they really stayed out.`);
  return lines.join("\n");
}

export function correctText(r: Exclude<CorrectResult, NeedsChoice>) {
  const lines = [`Corrected the note in **${r.journal.name}**.`];
  if (r.previous.text !== r.note.text) lines.push(`Was: ${quote(r.previous.text)}`, `Now: ${quote(r.note.text)}`);
  if (r.trade) lines.push(`Now on ${r.dayLabel}'s trade: ${tradeLine(r.trade)}.`);
  else if (r.previous.date !== r.note.tradingDate) lines.push(`Moved from ${r.previous.date} to ${r.dayLabel}.`);
  lines.push(`noteId \`${r.note.id}\``);
  return lines.join("\n");
}

export function notesText(r: NotesResult) {
  const range = r.fromDate === r.toDate ? r.fromDate : `${r.fromDate} to ${r.toDate}`;
  if (!r.days.length) return `No ${r.symbol ? `${r.symbol.toUpperCase()} trade ` : ""}notes in **${r.journal.name}** for ${range}.`;
  const lines = [`Notes in **${r.journal.name}**, ${range}${r.symbol ? `, ${r.symbol.toUpperCase()} trades` : ""} (the trader's own words):`];
  for (const d of r.days) {
    lines.push("", `### ${d.dayLabel} (${d.date})${d.tradesThatDay === 0 ? ", no trades" : ""}`);
    for (const n of d.dayNotes) lines.push(`- ${n.kind === "stayed_out" ? "Stayed out" : "Day"}: ${quote(n.text)} — noteId \`${n.id}\``);
    for (const { note, trade, fills } of d.tradeNotes) {
      const on = trade
        ? tradeLine(trade)
        : fills.length
          ? fills.map((f) => `${f.symbol} ${f.side} ×${f.quantity}${f.time ? ` at ${f.time} IST` : ""}`).join(", ")
          : "a fill no longer in the journal";
      lines.push(`- Trade, ${on}: ${quote(note.text)} — noteId \`${note.id}\``);
    }
  }
  if (r.truncated) lines.push("", "More notes exist in this range than shown. Ask for a shorter range.");
  return lines.join("\n");
}
