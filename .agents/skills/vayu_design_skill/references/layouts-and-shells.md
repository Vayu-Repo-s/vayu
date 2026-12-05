# Layouts, App Shells & Panel Architecture

Every screen in Vayu follows Linear Web's architectural grammar: an **outer neutral frame** holding the navigation rail, an **inset `1px`-bordered workspace canvas**, **slim `38px–40px` stacked headers**, and clean **`1px` hairline splits** for master-detail and right-hand inspector panels.

### Verified Linear Web References (Mobbin)
- [Issue list — Outer frame, left sidebar, inset white canvas & 2-tier header](https://mobbin.com/screens/fd1b4d88-f021-49a3-98af-4cd3a87e1d29?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Grouped project issues — Full-bleed group bands (`In Progress`, `Todo`, `Done`)](https://mobbin.com/screens/ef923b0e-9a40-4fdd-80f2-f3aafb4f36ce?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Inbox split view — Master list + centre detail + right `Properties` / `Labels` cards](https://mobbin.com/screens/beb9d6b3-ec34-46d7-9332-320fcb32a338?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Issue detail — Top-right `2 / 5` stepper, activity timeline & comment composer](https://mobbin.com/screens/f00cc4fb-4083-43fc-a0fb-703a6c4ef771?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Settings shell — Dedicated settings sidebar + centered `640px` content column](https://mobbin.com/screens/fea37c46-ab06-4d46-86c7-333ffb0db455?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Workspace home — Minimalist centered AI composer (`Ask Linear...`)](https://mobbin.com/screens/f71cec1e-a119-485b-9164-969169030e1a?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)

---

## 1. Master App Shell (Outer Frame + Inset Canvas)

```text
┌── Outer Frame (--app-frame: #F4F5F8 light / #08090A dark) ─────────────────────────┐
│  [JM] Journal Switcher ▾   🔍  [📝]  ┌── Inset Canvas (#FFFFFF / #101113, 10px) ──┐ │
│                                     │ Breadcrumb › View Title        2/5 ↑↓  ◫  │ │
│  Today                              ├────────────────────────────────────────────┤ │
│  Week review                        │ [All] [Active] [Stayed out]     ⧩  ⇄   ◫  │ │
│                                     ├────────────────────────────────────────────┤ │
│  Sessions ▾                         │                                            │ │
│   ● Weekly review · 23–29 Nov       │                                            │ │
│     Today · 2 Dec                   │       Main Content / Split Workspace       │ │
│     NIFTY expiry notes              │                                            │ │
│                                     │                                            │ │
│  Workspace ▾                        │                                            │ │
│   ⏰ Automations                     │                                            │ │
│   ◈ Memory                          │                                            │ │
│   ⊞ Sheet                           └────────────────────────────────────────────┘ │
│  [? / Markets footer]                                         ▷ Ask Vayu   🕒      │
└────────────────────────────────────────────────────────────────────────────────────┘
```

### Shell Construction Rules
- **Viewport lock on desktop (`≥1024px`):** `h-dvh overflow-hidden bg-[var(--app-frame)] flex`. The browser window itself never scrolls; only internal content panes scroll independently.
- **Inset margin:** On `≥768px`, wrap the main workspace area in `p-2 pl-0` (or `p-2` when the left sidebar is collapsed) so the `1px`-bordered `rounded-[10px]` main canvas visibly floats inside the outer `--app-frame` surface.
- **Bottom-right ambient utility strip (optional):** When an outer bottom gutter (`22px–24px`) is present, quiet `12px` muted controls (like Linear's `▷ Ask Linear`) sit flush right without covering scroll content.

---

## 2. Left Sidebar (`224px–264px`)

- **Header (`40px–44px`, `px-3`):**
  - Left: Compact workspace/journal switcher trigger (`20px–22px` rounded-md avatar chip + `13px` `500` name + `12px` muted chevron, `28px` height, `hover:bg-[var(--sidebar-hover)]`).
  - Right: Compact `28px × 28px` `rounded-md` icon actions (e.g., Search/Command `⌘K`, New Session/Log `square-pen`, or Sidebar Collapse `PanelLeftClose`).
- **Navigation Rows:**
  - Height: **`28px`** (`h-7`), horizontal padding `8px–10px`, `rounded-md` (`6px`), vertical gap `2px`.
  - Icon: `15px` (`size-[15px]`, `strokeWidth={1.75}`), `--sidebar-muted` when idle, `--sidebar-accent-foreground` when active.
  - Label: `13px` (`font-normal` idle, `font-medium` active), single-line `truncate`, optional right-aligned count or unread dot (`6px` `#5E6AD2` dot or `12px` `tabular-nums` muted count).
  - States: Idle `transparent` → Hover `var(--sidebar-hover)` → Active `var(--sidebar-accent)` (neutral fill — **never** a heavy left accent bar or full saturated blue row).
- **Collapsible Section Groups:**
  - Group label (`Sessions ▾`, `Workspace ▾`): `24px` height, `11.5px–12px` `500` `--sidebar-muted`, tiny `10px` disclosure triangle, `12px–16px` top margin between groups.

---

## 3. Two-Tier Slim Header (`40px` + `38px`)

Linear avoids tall `120px` hero banners inside productivity views. Every workspace screen uses either **Bar 1 alone** (detail, chat, settings) or **Bar 1 + Bar 2** (lists, sheets, reviews, analytics):

1. **Bar 1 — Context & Title Bar (`h-10` / `40px`, `px-4`, `border-b border-[var(--border-subtle)]`):**
   - **Left:** Sidebar reopen button (when collapsed or `<768px`) + `13px` breadcrumb trail (`Journal › Weekly review` with muted `›` separator, final segment `font-medium text-foreground`) + subtle inline star/status badge or `•••` overflow trigger.
   - **Right:** Contextual sequence stepper (`2 / 5` in `12px tabular-nums text-muted-foreground` + `26px` `↑` `↓` icon buttons), copy-link icon, and right-panel toggle (`PanelRight`, `28px × 28px`).
2. **Bar 2 — View & Filter Sub-Toolbar (`h-[38px]`, `px-4`, `border-b border-[var(--border-subtle)]`):**
   - **Left:** Compact `26px`-tall pill/segmented view tabs (`All`, `Open`, `Closed`, `Issues` — see `buttons-and-controls.md`).
   - **Right:** `Filter` (`ListFilter`) and `Display` (`SlidersHorizontal`) compact `26px–28px` ghost/outline triggers; active filter count shows a `5px` `#5E6AD2` indicator dot on the icon button.

---

## 4. Core Screen Archetypes

### A. Full-Bleed Grouped List / Table View (Trades, Executions, Sessions, Days)
- **Group Header Band:** Full-width `h-9` (`36px`), `px-4`, `bg-[var(--muted)]`, `border-y border-[var(--border-subtle)]` (top border omitted on first group). Left: disclosure chevron + `14px` status icon + `13px font-medium` group title + `12px tabular-nums text-muted-foreground` count (`In Progress 4` / `Mon 23 Nov · 4 fills`). Right: `24px` `+` quick-add icon button.
- **List Row:** Full-width `h-[38px]`–`40px`, `px-4`, `border-b border-[var(--border-subtle)]`, `hover:bg-[var(--accent)]`.
  - **Left cluster:** Priority/side indicator + monospace/tabular ID or IST time (`09:20`) + `13px font-medium text-foreground` primary symbol/title + muted secondary context (`› Strategy / Note preview` truncated cleanly).
  - **Right cluster (`shrink-0 flex items-center gap-2`):** Compact `22px` metadata chips + signed INR P&L (`13px tabular-nums`) + short IST date (`Nov 23`).

### B. Split Master-Detail + Properties Inspector (Inbox, Day Review, Trade Detail)
- **2-Pane or 3-Pane Inside the Inset Canvas:**
  - **Master column (`300px–340px`, `border-r border-[var(--border)]`):** Scrollable two-line item rows (`px-3 py-2.5 rounded-md mx-1.5 my-0.5`, active row `bg-[var(--accent-active)]`).
  - **Centre detail (`flex-1 min-w-0 overflow-y-auto px-8 py-7`):** Centered `max-w-[680px]` content: `22px font-semibold` title, clean body/evidence blocks, `1px` hairline section divider, chronological `Activity` / `Correction history` list (`18px` avatar/source dot + `13px` summary + `12px` IST timestamp), and bordered inline note/comment composer at bottom.
  - **Right inspector (`240px–300px` for stacked property cards, or `340px–720px` resizable harness right panel):**
    - Stacked `rounded-lg` (`8px`) `bg-[var(--card)]` `border border-[var(--border)]` cards (`p-3.5`, `gap-2.5` between cards) titled `Properties ▾`, `Rules & Tags ▾`, `Progress ▾` ([Project overview](https://mobbin.com/screens/186d053a-bfff-4742-8333-06cd35a58e5b?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)).
    - Always declare `container-type: inline-size` on resizable right panels so internal KPI grids collapse from 2–3 columns to 1 column at `≤420px`.

### C. AI Harness Conversation & Composer View (`/harness` Centre Pane)
- **Scroll region:** Full pane width so the scrollbar sits flush against the right panel divider; inner message rows, inline OpenUI `ChartCard`s, `ProposalCard`s, and `SessionComposer` align to `max-w-[46rem]` (`736px`) centered with `px-4 md:px-6`.
- **Empty session state:** Centered calm greeting (`18px–20px font-semibold` + `13px text-muted-foreground` subtitle) directly above the `rounded-[10px]` bordered composer ([Workspace home](https://mobbin.com/screens/f71cec1e-a119-485b-9164-969169030e1a?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)).

### D. Centered Settings & Preferences View (`max-w-[640px]`)
- Optional `< Back to journal` top-left sidebar row when in dedicated settings mode.
- Single centered `max-w-[640px]` column (`py-9 px-6`): `24px font-semibold` page title, `24px` vertical spacing between sections, `14px font-medium` section header + `13px text-muted-foreground` 1–2 line explanation above a `rounded-lg` (`8px`) `border border-[var(--border)] bg-[var(--card)]` card containing `1px`-divided setting rows.

---

## 5. Responsive Adaptation (`<1024px` & `<768px`)

- **Tablet (`768px–1023px`):** Keep the left sidebar (`224px–264px`, collapsible via `⌘B`) + inset centre canvas; convert the right inspector/dashboard panel into a slide-over drawer (`w-[min(460px,88vw)]`, trapped focus, `Escape` close).
- **Mobile (`<768px`):**
  - Remove outer `8px` frame inset so the workspace uses 100% of the `390px` viewport width cleanly.
  - Left sidebar becomes a `288px` (`max-w-[85vw]`) modal drawer; right panel becomes a modal bottom sheet (`rounded-t-xl`).
  - Increase interactive row/button touch targets to **`44px` minimum** (`min-h-11`) and form font-size to `16px` while keeping Linear's `1px` hairline clarity and `#5E6AD2` accents.
  - Sync composer bottom offset with `window.visualViewport.height` when the soft keyboard opens.
