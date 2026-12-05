import { describe, expect, it } from "vitest";
import {
  importRowFromNote,
  insertMention,
  matchingCommands,
  mentionLimitReached,
  mentionQueryAt,
  mentionsInText,
  parseSlash,
  slashMenuQuery,
  toMention,
  type Mention,
  type MentionOption,
} from "@/components/harness/composerInput";

const tcs: MentionOption = {
  kind: "trade",
  label: "TCS 10:30",
  executionId: "exec1" as never,
  detail: "Buy 5 TCS @ ₹4001 · 24 Nov 10:30",
};
const lastWeek: MentionOption = {
  kind: "week",
  label: "last week",
  date: "2026-11-23",
  detail: "23 Nov to 29 Nov",
};

describe("slash commands", () => {
  it("opens the menu only while the command word is typed", () => {
    expect(slashMenuQuery("/")).toBe("");
    expect(slashMenuQuery("/No")).toBe("no");
    expect(slashMenuQuery("/note ")).toBeNull();
    expect(slashMenuQuery("hi /note")).toBeNull();
    expect(matchingCommands("r").map((c) => c.name)).toEqual([
      "review",
      "rule",
    ]);
    expect(matchingCommands("")).toHaveLength(4);
  });

  it("parses the command and its text; unknown words stay messages", () => {
    expect(parseSlash("/note  took it too early ")).toEqual({
      command: "note",
      text: "took it too early",
    });
    expect(parseSlash("/REVIEW")).toEqual({ command: "review", text: "" });
    expect(parseSlash("/rule\nmax 2 trades")).toEqual({
      command: "rule",
      text: "max 2 trades",
    });
    expect(parseSlash("/notes hi")).toEqual({ command: null });
    expect(parseSlash("why /note")).toEqual({ command: null });
  });
});

describe("@ mentions", () => {
  it("finds the query at the caret, with single spaces", () => {
    expect(mentionQueryAt("@", 1)).toEqual({ start: 0, end: 1, text: "" });
    expect(mentionQueryAt("see @last we", 12)).toEqual({
      start: 4,
      end: 12,
      text: "last we",
    });
    expect(mentionQueryAt("mail a@b.com", 12)).toBeNull();
    expect(mentionQueryAt("@tcs  ", 6)).toBeNull();
    expect(mentionQueryAt("@ tcs", 5)).toBeNull();
    expect(mentionQueryAt("@tcs\nx", 6)).toBeNull();
    expect(mentionQueryAt("no at here", 10)).toBeNull();
  });

  it("inserts the label, keeps the caret after it and adds the chip once", () => {
    const q = mentionQueryAt("why @tc was early", 7)!;
    const first = insertMention("why @tc was early", q, tcs, []);
    expect(first.text).toBe("why @TCS 10:30 was early");
    expect(first.caret).toBe(15);
    const atEnd = insertMention(
      "why @tc",
      mentionQueryAt("why @tc", 7)!,
      tcs,
      [],
    );
    expect(atEnd.text).toBe("why @TCS 10:30 ");
    expect(atEnd.caret).toBe(15);
    expect(first.mentions).toEqual([toMention(tcs)]);
    expect(first.mentions[0]).not.toHaveProperty("detail");

    const again = insertMention(
      first.text + " @t",
      mentionQueryAt(first.text + " @t", first.text.length + 3)!,
      tcs,
      first.mentions,
    );
    expect(again.mentions).toHaveLength(1);
  });

  it("sends only chips still in the text, at most 10", () => {
    const chips: Mention[] = [toMention(tcs), toMention(lastWeek)];
    expect(mentionsInText("about @last week only", chips)).toEqual([
      toMention(lastWeek),
    ]);
    const many = Array.from({ length: 12 }, (_, i) => ({
      kind: "symbol" as const,
      label: `S${i}`,
      symbol: `S${i}`,
    }));
    const text = many.map((m) => `@${m.label}`).join(" ");
    expect(mentionsInText(text, many)).toHaveLength(10);
  });
});

describe("[Import] row", () => {
  it("reads a successful import", () => {
    expect(
      importRowFromNote(
        "[Import] The trader imported a tradebook equity.csv: 6 fills (6 new) for 23 Nov to 24 Nov; 1 row skipped as invalid (import id k1).",
      ),
    ).toEqual({
      label: "Imported tradebook · 6 fills",
      status: "done",
      error: null,
    });
    expect(
      importRowFromNote(
        "[Import] The trader imported a tradebook: 1 fills (1 new) for 24 Nov (import id k2).",
      )?.label,
    ).toBe("Imported tradebook · 1 fill");
  });

  it("reads a failed import with its reason", () => {
    expect(
      importRowFromNote(
        "[Import] The tradebook x.csv could not be imported: Missing column trade_date (import id k3).",
      ),
    ).toEqual({
      label: "Tradebook import didn't work",
      status: "failed",
      error: "Missing column trade_date",
    });
  });

  it("ignores other system messages", () => {
    expect(importRowFromNote("[Card] Approved")).toBeNull();
    expect(importRowFromNote("[Mentions] …")).toBeNull();
  });
});

describe("mention aliases", () => {
  it("reuses the existing chip's label for another name of the same week", () => {
    const thisWeek = toMention({ ...lastWeek, label: "this week", date: "2026-11-30" });
    const alias: MentionOption = {
      kind: "week",
      label: "week of 30 Nov",
      date: "2026-11-30",
      detail: "30 Nov to 6 Dec",
    };
    const text = "@this week and @we";
    const next = insertMention(text, mentionQueryAt(text, text.length)!, alias, [thisWeek]);
    expect(next.text).toBe("@this week and @this week ");
    expect(next.mentions).toEqual([thisWeek]);
    expect(mentionsInText(next.text, next.mentions)).toEqual([thisWeek]);
  });
});

describe("mention limit", () => {
  const days: Mention[] = Array.from({ length: 10 }, (_, i) => ({
    kind: "day",
    label: `${i + 1} Nov`,
    date: `2026-11-${String(i + 1).padStart(2, "0")}`,
  }));
  const text = days.map((d) => `@${d.label}`).join(" ") + " ";

  it("blocks an 11th mention but not one already in the message", () => {
    expect(mentionLimitReached(text, days, tcs)).toBe(true);
    expect(
      mentionLimitReached(text, days, { ...days[0], detail: "Mon 1 Nov" }),
    ).toBe(false);
  });

  it("counts only chips still in the text", () => {
    expect(mentionLimitReached(text.replace("@1 Nov", ""), days, tcs)).toBe(
      false,
    );
    expect(mentionLimitReached("", [], lastWeek)).toBe(false);
  });
});
