# Typography, Widths, Spacing & Radii

Linear's signature feel comes from **compact `13px` `Inter`**, **medium (`500`) weight instead of heavy bold (`700`)**, **tight display tracking**, **strict `4px` spatial rhythm**, and **crisp `6px–10px` corner radii**.

### Verified Linear Web References (Mobbin)
- [Issue list — `13px` row titles, `12px` metadata chips & tabular short dates](https://mobbin.com/screens/fd1b4d88-f021-49a3-98af-4cd3a87e1d29?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [General settings — `24px` page title, `14px` section headings & `13px` helper copy](https://mobbin.com/screens/fea37c46-ab06-4d46-86c7-333ffb0db455?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Issue detail — `22px` content title, `12px` breadcrumb & `2 / 5` stepper](https://mobbin.com/screens/f00cc4fb-4083-43fc-a0fb-703a6c4ef771?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Onboarding flow — `28px` centered hero heading & `14px` calm subtitle](https://mobbin.com/flows/cbaf58a9-fd84-4afe-b214-e65b24484013?tab=screens&utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)

---

## 1. Font Stack & Optical Settings

- **UI & Display Font:** Variable `Inter` (`--font-inter`, loaded via `next/font/google` with `axes: ["opsz"]`), fallback `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`.
- **Monospace (IDs, Keyboard Shortcuts, Raw Broker Codes):** `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` at `11.5px–12px`.
- **Weights Allowed:** `400` (Regular), `500` (Medium), `600` (SemiBold). **Avoid `700`/`800` Bold** in app UI — Linear achieves hierarchy through contrast and `500`/`600` weight, never thick heavy strokes.

---

## 2. Linear Type Scale for Vayu

| Role | Size / Line-Height | Weight | Letter-Spacing | Where Used |
| :--- | :--- | :--- | :--- | :--- |
| **Onboarding / Empty Hero Title** | `26px–28px` / `1.18` | `600` | `-0.025em` | Welcome & setup screens (`Welcome to Vayu`) |
| **Page / Settings / Detail Title** | `20px–24px` / `1.22` | `600` | `-0.02em` | Settings headers (`General`), Day/Trade Detail titles |
| **Prominent KPI / P&L Summary** | `22px–28px` / `1.15` | `500` or `600` | `-0.02em` | Dashboard/Review realized P&L (`font-variation-settings: "opsz" 32`, `tabular-nums`) |
| **Modal / Section Card Title** | `15px–16px` / `1.35` | `600` | `-0.015em` | Dialog titles (`Delete execution?`), major section headings |
| **AI Conversation / Prose** | `14.5px–15px` / `1.55` | `400` | `-0.01em` | Vayu AI markdown replies, reflection paragraphs, notes |
| **Core UI Row & Control (Default)** | **`13px` / `1.4`** (`18px`) | `500` (active/title), `400` (body) | `-0.008em` | Sidebar items, buttons, list row titles, menu items, settings labels, desktop inputs |
| **Mobile Input (iOS Zoom Guard)** | `16px` / `1.4` (`<768px` only) | `400` | `0` | `<input>`, `<textarea>`, `<select>` on `<768px` so iOS Safari never auto-zooms |
| **Sub-header / Helper / Table Head** | `12px` / `1.4` (`16.5px`) | `500` (headers), `400` (help) | `0` | Sidebar group labels (`Your journals`), chip text, card descriptions, breadcrumbs |
| **Micro Metadata & Shortcuts** | `11px–11.5px` / `1.35` | `400` or `500` | `+0.01em` | Shortcut hints (`⌘K`, `G then S`), chart axis ticks, compact calendar sub-labels |

> **Never use `UPPERCASE` kickers with `0.15em` wide tracking above headings.** Linear uses calm sentence-case `12px` muted section labels (`Workspace`, `Your teams`, `General notifications`).

---

## 3. Numeric & Symbol Discipline (Mandatory)

1. **Tabular Figures Everywhere (`font-variant-numeric: tabular-nums`):**
   Apply `tabular-nums` to all INR amounts (`+₹1,23,456.78`), execution prices (`149.65`), quantities, IST timestamps (`09:20 IST`), short dates (`Mon 23 Nov`), counts (`Backlog 4`), and steppers (`2 / 5`). Numbers in vertical lists must align to the pixel.
2. **Contract & Instrument Wrapping:**
   Long NSE/NFO/MCX symbols (`BANKNIFTY26NOV52400CE`) use `overflow-wrap: anywhere` (`wrap-anywhere` in Tailwind) inside narrow panels rather than clipping contract strikes or ellipsizing digits.
3. **Single-Line Truncation Only Where Safe:**
   Truncate session titles or journal names in the `224–264px` sidebar (`truncate`), always pairing with a full accessible label or `title`, and **never** truncate a monetary value or partial/unknown P&L qualification.

---

## 4. Spacing Grid (`4px` Base)

All padding, gaps, and margins snap to Linear's compact scale:

| Token / Step | Pixels | Typical Usage |
| :--- | :--- | :--- |
| `0.5` / `1` | `2px` / `4px` | Popover inner padding (`4px`), icon-to-badge micro-gap, stacked label/sub-label gap |
| `1.5` / `2` | `6px` / `8px` | Outer workspace inset (`8px`), button icon-to-text gap (`6px`), toolbar button cluster gap (`6px`), sidebar group padding (`8px`) |
| `3` | `12px` | Compact card padding (`12px`), 2-column modal form column gap (`12px`), list row horizontal inset (`12px–16px`) |
| `4` | `16px` | Standard panel/card padding (`16px`), modal form row gap (`16px`), settings card row padding (`14px 16px`) |
| `5` / `6` | `20px` / `24px` | Modal outer padding (`20px`), desktop workspace horizontal padding (`24px`), vertical gap between settings groups (`24px`) |
| `8` / `10` | `32px` / `40px` | Settings page top inset (`36px–40px`), major detail view section breaks (`32px`) |

---

## 5. Container Widths & Layout Measures

| Surface | Width / Measure | Reference Behavior |
| :--- | :--- | :--- |
| **Left Sidebar Rail** | `224px–264px` desktop (`288px` mobile drawer) | Fixed width on outer frame; collapses completely via `⌘B` / header toggle |
| **Split Master List (e.g., Inbox / Days)** | `300px–340px` | Fixed/resizable left column inside the inset canvas with `1px` right border |
| **Right Inspector / Side Panel** | `240px–320px` (properties) or `340px–720px` (`460px` default harness dock) | Uses `@container` queries so KPIs/cards reflow on panel width, not viewport |
| **Settings & Structured Forms** | `max-w-[640px]` (`40rem`), centered | Matches Linear's `General` / `Notifications` / `Preferences` centered column |
| **AI Conversation & Detail Prose** | `max-w-[736px]` (`46rem`), centered | Full-bleed scroll container at pane edge; prose & composer centered inside |
| **Full-Bleed Lists, Sheets & Tables** | `100%` of workspace pane | Group bands (`#F7F8FA` / `#151619`) and row dividers stretch edge-to-edge |
| **Modals / Dialogs** | `400px–420px` (confirm), `480px–520px` (form/date-picker) | `max-w-[calc(100vw-32px)]` on phones |
| **Dropdown / Filter / Command Popover** | `220px–260px` (menus), `520px–560px` (`⌘K` palette) | Compact, anchored (`4px–6px` offset) |

---

## 6. Border-Radius Scale

Linear avoids bubbly `16px–24px` pill-cards on workspace UI. Keep corners crisp and geometric:

| Element | Radius | Tailwind Class |
| :--- | :--- | :--- |
| Checkboxes, kbd shortcut chips, micro status tags | `4px` | `rounded` / `rounded-[4px]` |
| **Buttons, inputs, selects, sidebar rows, menu rows, view tabs** | **`6px`** | `rounded-md` (`6px`) |
| **Settings cards, property cards, chart cards, popovers, toasts** | **`8px`** | `rounded-lg` (`8px`) |
| **Main inset workspace canvas, AI composer box** | **`10px`** | `rounded-[10px]` |
| **Modal dialogs, mobile bottom sheets (top corners)** | **`12px`** | `rounded-xl` (`12px`) |
| **Metadata chips, segmented filter pills, avatars, switches** | **`9999px`** | `rounded-full` |
