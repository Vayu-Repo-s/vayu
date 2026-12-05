// Pure composer logic for the harness (design.md §0.2, backend.md §7.14): `/`
// commands, `@` mentions and the quiet "[Import]" row. No React, so it's tested
// directly; `useComposer` wires it to the textarea.

import type { Mention, MentionOption } from "@/convex/lib/mentions";

export type { Mention, MentionOption };

/** At most this many mentions go with one message (backend `MAX_MENTIONS`). */
export const MAX_MENTIONS = 10;

// ---- `/` commands -----------------------------------------------------------

export type SlashCommandName = "review" | "import" | "note" | "rule";

export interface SlashCommand {
  name: SlashCommandName;
  /** What the menu shows, e.g. "/note". */
  label: string;
  /** The menu's second line. */
  detail: string;
  /** `note` and `rule` need text after the command; the others run alone. */
  takesText: boolean;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    name: "review",
    label: "/review",
    detail: "Start this week's review",
    takesText: false,
  },
  {
    name: "import",
    label: "/import",
    detail: "Import a Zerodha tradebook (CSV)",
    takesText: false,
  },
  {
    name: "note",
    label: "/note",
    detail: "Save a note to a trade or day",
    takesText: true,
  },
  {
    name: "rule",
    label: "/rule",
    detail: "Set a rule, like a daily trade limit",
    takesText: true,
  },
];

/**
 * While the trader is still typing the command word ("/", "/no"), the menu
 * filters to the matching commands. `null` once there is a space or the text
 * doesn't start with "/".
 */
export function slashMenuQuery(text: string): string | null {
  const m = /^\/([a-z]*)$/i.exec(text);
  return m ? m[1].toLowerCase() : null;
}

export function matchingCommands(query: string): SlashCommand[] {
  return SLASH_COMMANDS.filter((c) => c.name.startsWith(query.toLowerCase()));
}

export type ParsedSlash =
  { command: SlashCommandName; text: string } | { command: null };

/**
 * The command a message runs on send. "/note took it too early" →
 * `{ command: "note", text: "took it too early" }`. An unknown "/word" is an
 * ordinary message (`command: null`).
 */
export function parseSlash(input: string): ParsedSlash {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(input.trim());
  if (!m) return { command: null };
  const name = m[1].toLowerCase();
  const cmd = SLASH_COMMANDS.find((c) => c.name === name);
  if (!cmd) return { command: null };
  return { command: cmd.name, text: (m[2] ?? "").trim() };
}

// ---- `@` mentions -----------------------------------------------------------

export interface MentionQuery {
  /** Index of the "@". */
  start: number;
  /** Index just past the typed query (the caret). */
  end: number;
  /** What follows "@", sent as `searchMentions({ text })`. */
  text: string;
}

/**
 * The "@…" being typed at the caret, if any. The "@" must start the text or
 * follow whitespace (so emails don't open the picker), and the query may hold
 * single spaces ("@last week", "@26 nov") but not a newline or a double space.
 */
export function mentionQueryAt(
  text: string,
  caret: number,
): MentionQuery | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || /\n|\s\s|^\s/.test(query)) return null;
  return { start: at, end: caret, text: query };
}

/** The chip the backend expects: the option without its `detail` line. */
export function toMention(option: MentionOption): Mention {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { detail, ...mention } = option;
  return mention as Mention;
}

function mentionKey(m: Mention): string {
  switch (m.kind) {
    case "day":
    case "week":
      return `${m.kind}:${m.date}`;
    case "symbol":
      return `symbol:${m.symbol}`;
    case "trade":
      return `trade:${m.executionId}`;
    case "rule":
      return `rule:${m.habitId}`;
  }
}

/**
 * Picks an option: the typed "@query" becomes "@<label>" plus one space in the
 * text, and the chip joins the list (once). Returns the new text, the caret
 * after that space, and the chips.
 */
export function insertMention(
  text: string,
  query: MentionQuery,
  option: MentionOption,
  mentions: readonly Mention[],
): { text: string; caret: number; mentions: Mention[] } {
  const rest = text.slice(query.end);
  const chip = toMention(option);
  const key = mentionKey(chip);
  // An alias of a chip already in the message ("week of 30 Nov" for "this
  // week") reuses that chip's label, so the text and the chip stay in step.
  const existing = mentions.find((m) => mentionKey(m) === key);
  const label = existing?.label ?? option.label;
  // One space after the chip: reuse the one already there, if any.
  const spaced = /^\s/.test(rest);
  const token = spaced ? `@${label}` : `@${label} `;
  const next = text.slice(0, query.start) + token + rest;
  const list = existing ? [...mentions] : [...mentions, chip];
  return {
    text: next,
    caret: query.start + token.length + (spaced ? 1 : 0),
    mentions: list,
  };
}

/**
 * The chips still in the text at send time: a chip whose "@label" was edited
 * away is dropped, and at most `MAX_MENTIONS` go.
 */
export function mentionsInText(
  text: string,
  mentions: readonly Mention[],
): Mention[] {
  return mentions
    .filter((m) => text.includes(`@${m.label}`))
    .slice(0, MAX_MENTIONS);
}

/**
 * Picking `option` would make an 11th mention: the message already carries
 * `MAX_MENTIONS` chips still in the text, and this isn't one of them.
 */
export function mentionLimitReached(
  text: string,
  mentions: readonly Mention[],
  option: MentionOption,
): boolean {
  const live = mentionsInText(text, mentions);
  if (live.length < MAX_MENTIONS) return false;
  const key = mentionKey(toMention(option));
  return !live.some((m) => mentionKey(m) === key);
}

// ---- "[Import]" quiet row ---------------------------------------------------

export interface ImportRow {
  /** "Imported tradebook · 6 fills" or "Tradebook import didn't work". */
  label: string;
  status: "done" | "failed";
  /** The reason, when `failed`. */
  error: string | null;
}

/**
 * The quiet row for an "[Import] …" system message in a session (backend.md
 * §7.14). `null` for any other text.
 */
export function importRowFromNote(text: string): ImportRow | null {
  if (!text.startsWith("[Import]")) return null;
  const failed =
    /could not be imported:\s*([\s\S]*?)(?:\s*\(import id [^)]*\))?\.?$/.exec(
      text,
    );
  if (failed) {
    return {
      label: "Tradebook import didn't work",
      status: "failed",
      error: failed[1].trim() || "Something went wrong.",
    };
  }
  const fills = /: (\d+) fills? \(/.exec(text);
  const n = fills ? Number(fills[1]) : null;
  return {
    label:
      n === null
        ? "Imported tradebook"
        : `Imported tradebook · ${n} ${n === 1 ? "fill" : "fills"}`,
    status: "done",
    error: null,
  };
}
