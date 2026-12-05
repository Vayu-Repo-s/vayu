# Modals, Menus, Toasts, Charts, Empty States & Onboarding

Every floating overlay, data chart, empty state, and setup screen in Vayu follows Linear Web's restrained, low-noise patterns verified on Mobbin.

### Verified Linear Web References (Mobbin)
- [Destructive confirmation dialog — `Delete` modal (`420px`)](https://mobbin.com/screens/c4e6a99e-5c6f-4d93-894a-f566b758608b?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Structured settings modal — `Customize sidebar` with grouped sections](https://mobbin.com/screens/9e6c1c6e-764e-4314-8f7e-83106663422e?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [2-column creation modal — `Create customer` dialog](https://mobbin.com/screens/884ec36e-0aef-464e-863c-49ef977d6371?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Dual-month date picker modal — `#5E6AD2` selected date circle](https://mobbin.com/screens/cee57d6f-d045-48a2-814a-442e3da87eea?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Filter menu popover — Search input + `28px` rows + `F` shortcut hint](https://mobbin.com/screens/ed670cda-0527-4716-a1a6-0159f12c4f42?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Overflow action menu + cascading submenu (`⇧ P`, `⇧ R`, `⌥ F`)](https://mobbin.com/screens/ea0c3b2c-ecb7-4f3a-8c91-4b96acbec446?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Bottom-right toast — `Team identifier updated`](https://mobbin.com/screens/fea37c46-ab06-4d46-86c7-333ffb0db455?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Empty states — Monochrome isometric line art + single `#5E6AD2` CTA](https://mobbin.com/screens/802f25ee-8c7a-4f53-9712-8cd7596be9eb?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp) · [Empty filtered list](https://mobbin.com/screens/9a431d93-86be-4e95-9af4-e30c5f01383a?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Onboarding flow — Centered minimalist steps & `#5E6AD2` primary CTA](https://mobbin.com/flows/cbaf58a9-fd84-4afe-b214-e65b24484013?tab=screens&utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Progress & analytics chart cards — Inline KPI legend, linear area & hover tooltip](https://mobbin.com/screens/024609e1-dd35-41a9-a7c7-102716b3da3c?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp) · [Incomplete/out-of-window hatch](https://mobbin.com/screens/186d053a-bfff-4742-8333-06cd35a58e5b?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)

---

## 1. Modals & Confirmation Dialogs

- **Backdrop Scrim:** Flat `rgba(15, 17, 21, 0.28)` in light mode, `rgba(0, 0, 0, 0.60)` in dark mode. Avoid heavy `backdrop-blur-md` that muddies background context.
- **Container:** `rounded-xl` (`12px`), `bg-[var(--popover)]`, `border border-[var(--border)]`, `shadow-[var(--shadow-modal)]`, `p-5` (`20px`).
- **Widths:**
  - **Destructive / Simple Confirmation:** `max-w-[420px]` (`Delete "RELIANCE · 26 Nov"?`). Title `15px font-semibold text-foreground`, explanation `13px text-muted-foreground leading-relaxed mt-1.5`, right-aligned footer `mt-5 flex justify-end gap-2` with `Cancel` (`outline`, `30px–32px`) + `Delete` (`destructive` `#E5484D`, `30px–32px`).
  - **Structured Form / Creation Modal:** `max-w-[480px]`–`520px`. Top header `flex items-center justify-between` with `15px font-semibold` title and `24px` ghost `×` button; body `2-column` grid (`grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-4`); optional subtle `border-t border-[var(--border-subtle)] pt-4 mt-5` footer with right-aligned `Cancel` + `#5E6AD2` primary CTA.
- **Date Picker Modal / Popover:** Compact `28px × 28px` `tabular-nums` day cells (`text-[12.5px]`), weekday header `Su Mo Tu We Th Fr Sa` (or `Mo–Su` for Vayu IST weeks) in `11.5px text-muted-foreground`, IST today marked with a subtle neutral ring (`bg-[var(--secondary)]`), selected date filled solid `#5E6AD2` `rounded-full text-white`.

---

## 2. Command Menus (`⌘K`), `/` & `@` Popovers & Filter Menus

Linear's menus are ultra-tight and keyboard-driven:

- **Frame:** `w-[220px]`–`260px` (`w-[520px]` for full command palette), `rounded-lg` (`8px`), `bg-[var(--popover)]`, `border border-[var(--border)]`, `shadow-[var(--shadow-popover)]`, inner list padding **`p-1` (`4px`)**.
- **Integrated Search Input (Filter / `@` Mention / Command Menus):**
  - Top row `h-8 px-2.5 flex items-center justify-between border-b border-[var(--border-subtle)]` with borderless `13px` input (`Add Filter...` / `Search symbols, rules, days...`) and optional right-aligned `11px` shortcut badge (`F` or `Esc`).
- **Menu Item Row:**
  - Height: **`28px` (`h-7`)**, `px-2 rounded-[5px] flex items-center gap-2 text-[13px] text-foreground cursor-default select-none`.
  - Left icon: `14px` (`size-3.5 text-muted-foreground`).
  - Active / highlighted row (keyboard or hover): `bg-[var(--accent)]` (`#F2F3F6` light / `#22242A` dark).
  - Right accessory: Monospace/compact shortcut hint (`⌘K`, `G then S`, `⇧ R`) in `11px text-[var(--subtle-foreground)]`, `✓` check for selected item, or `▸` (`10px`) for cascading submenus.
- **Section Dividers:** `my-1 h-px bg-[var(--border-subtle)] -mx-1`.

---

## 3. Floating Bottom-Right Toasts

- Anchor `bottom-4 right-4 z-50` (`max-w-[360px]`).
- Surface: `rounded-lg` (`8px`), `bg-[var(--popover)]`, `border border-[var(--border)]`, `shadow-[var(--shadow-toast)]`, `px-3.5 py-2.5 flex items-center gap-2.5`.
- Content: `15px` semantic status icon (`#30A46C` green check circle for saved updates, `#E5A000` amber alert for warnings, `#E5484D` red for failed actions) + `13px font-medium text-foreground` concise message (`Changes saved`) + quiet `×` close button (`text-muted-foreground hover:text-foreground`).

---

## 4. Empty States (Restrained Line Art)

Never use loud multi-color cartoons, emoji stacks, or marketing slogans in empty workspace views:

- **Layout:** Vertically & horizontally centered inside the active pane (`flex flex-col items-center justify-center py-16 text-center`).
- **Illustration:** Single monochrome `48px–64px` geometric/line-art SVG (`1.25px–1.5px` stroke in `#9CA0A8` light / `#525660` dark, optional subtle dashed isometric plane). For search zero-results (`No results found for "..."`), omit the illustration entirely and show only the `13px` muted text.
- **Copy:** One calm sentence (`13px font-medium text-muted-foreground`, `mt-3`): e.g., `No trades logged this week` or `No active rules yet`.
- **Action:** At most one `#5E6AD2` `sm` (`28px–30px`) button `12px` below (`Import tradebook` or `Create rule`), plus an optional quiet secondary link when needed.

---

## 5. Onboarding & Focused Setup Screens

Modeled on Linear's web onboarding ([Onboarding flow](https://mobbin.com/flows/cbaf58a9-fd84-4afe-b214-e65b24484013?tab=screens&utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)):

- **Canvas:** Clean, distraction-free full-viewport `--background` (`#FFFFFF` light / `#090A0B` dark) with zero sidebar chrome.
- **Column:** Centered `max-w-[460px]` (`px-5`), vertically balanced:
  1. `40px–48px` rounded-xl brand icon/mark centered at top (`mb-5`).
  2. `24px–28px font-semibold tracking-[-0.025em] text-foreground text-center` heading.
  3. `13.5px–14px text-muted-foreground text-center leading-relaxed mt-2 max-w-[400px]`.
  4. **Interactive Card (`mt-6 w-full rounded-xl border border-[var(--border)] bg-[var(--card-elevated)] shadow-xs divide-y divide-[var(--border-subtle)]`):** Contains concise benefit rows (`#5E6AD2` `✓` checkmarks), radio/checkbox options, or `#5E6AD2` switches (`px-5 py-3.5 text-left text-[13px]`).
  5. **Primary CTA (`mt-6`):** Solid `#5E6AD2` button (`h-9 w-full max-w-[260px] rounded-md` or `rounded-full text-[13px] font-medium text-white`).
  6. **Quiet Skip / Back Action (`mt-3`):** `text-[12.5px] text-muted-foreground hover:text-foreground` (`Skip for now` / `I'll do this later`).
  7. **Step Indicator:** Subtle `6px` progress dots (`bg-foreground/70` active, `bg-foreground/15` inactive) near the bottom edge or a `2px` top edge progress bar.

---

## 6. Analytics & Chart Cards (Linear + Vayu Honesty)

- **Card Container:** `rounded-lg` (`8px`), `border border-[var(--border)]`, `bg-[var(--card-elevated)]`, `p-4`, zero drop shadow.
- **Header & Inline KPI Legend:**
  - Card title `13px font-medium text-foreground` (`Realized P&L` with `12px text-muted-foreground` `before charges` immediately alongside/below).
  - Compact horizontal metric strip (`flex gap-5 mt-2.5 mb-3`): each metric renders a `6px` square/circle series color dot + `11.5px text-muted-foreground` label on line 1, and `15px font-semibold tabular-nums text-foreground` value on line 2 (`Scope 16` · `Completed 11`).
- **Plot Geometry:**
  - `1.5px` crisp linear or step strokes (never exaggerated wavy Bezier splines that invent intraday movement).
  - Area fills use a subtle vertical gradient from `14%–18%` series opacity at the stroke to `0%` at the zero baseline.
  - Gridlines: sparse horizontal `1px` `--chart-grid` lines only, visible `₹0` baseline, zero vertical grid clutter, start/end IST dates in `11px tabular-nums text-muted-foreground`.
  - **Incomplete / Unknown Intervals:** Follow Linear's diagonal hatch pattern (`repeating-linear-gradient(-45deg, ...)`) or explicit gap markers (`?` / `Unknown P&L` companion list) — **never** coerce `null`/unknown P&L to `₹0` or draw a continuous line across missing cost basis.
  - **Hover Tooltip:** Compact Tier 3 floating card (`rounded-lg border border-[var(--border)] bg-[var(--popover)] shadow-[var(--shadow-popover)] px-3 py-2 text-[12px] tabular-nums`), paired with keyboard-accessible table/value equivalents.
