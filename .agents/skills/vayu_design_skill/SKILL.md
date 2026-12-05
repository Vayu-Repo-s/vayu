---
name: vayu_design_skill
description: >-
  Canonical UI/UX design system skill for the Vayu web app, modeled on Linear Web
  (2026)'s interface, layout geometry, button styling, typography, spacing, motion,
  and Light + Dark color tokens (#5E6AD2 primary indigo-violet). Use whenever designing,
  building, restyling, or reviewing any screen, layout, shell, sidebar, header,
  button, form, input, modal, command menu, filter popover, split detail panel,
  chart card, empty state, onboarding step, color palette, typography, width,
  spacing, or animation in Vayu. Strictly for visual UI/UX design and styling only.
---

# Vayu Design Skill (`vayu_design_skill`)

This skill is the **single visual and UX design source of truth** for building new screens, sections, and components in Vayu. Every rule is derived directly from **[Linear Web (2026) on Mobbin](https://mobbin.com/apps/linear-web-9591f534-b2b8-40aa-a91a-fdbe183d0a5f)** across both **Light** and **Dark** modes (Linear's 2026 agent-era workspace: inset rounded canvas over the outer sidebar frame, `Ask Linear` composer patterns, pill view tabs, grouped settings cards, and refined Light/Dark contrast — **not** Linear's older pre-2024 flat layout), adapted solely where Vayu's Indian trading display rules (INR `₹` grouping, `tabular-nums`, honest P&L states, IST timestamps) apply.

> **Scope boundary:** This skill governs **visual design, layout, typography, colors, widths, spacing, component styling, and UI motion only**. Never use it to alter backend schemas (`convex/`), business logic, or data-fetching contracts.

---

## 1. Core Design Principles (The Linear Standard)

1. **Framed Inset Workspace, Not Floating Cards Everywhere:** Sit the left navigation directly on a subtle outer frame (`#F4F5F8` light / `#08090A` dark) and house the main work area inside an inset, `1px`-bordered rounded canvas (`#FFFFFF` light / `#101113` dark, `8px–10px` radius). Divide internal regions with `1px` hairlines rather than heavy drop shadows.
2. **Compact, High-Craft Utility Scale:** Default desktop interactive text, list rows, sidebar links, and buttons use **`13px` Inter** (`500` medium for controls/titles, `400` regular for secondary copy), `28px–32px` control heights, and tight `6px` radii (`44px` touch targets on `<768px`). Reserve `14px–15px` for long-form prose/AI conversation and `20px–24px` (`600`, `-0.02em`) for page titles.
3. **Linear Indigo-Violet (`#5E6AD2`) + Calm Neutrals:** Keep 95% of every screen neutral monochrome ink, subtle surface steps, and `1px` borders. Reserve **`#5E6AD2`** for primary CTAs, active switches, selected calendar/step markers, and focus rings; reserve semantic green/red/amber strictly for status dots, destructive actions, and signed P&L.
4. **Crisp Structural Borders Over Shadows (Not Every Nav Control):** Elevation comes from background luminance steps and `1px` borders on **meaningful structural boundaries** (inset canvas frame, grouped cards, inputs, dialogs, modals, hairline section dividers). Do **not** wrap every clickable nav row, sidebar action, link, or icon button in a border or elevated box — navigation links and ghost/utility actions sit transparent directly on their parent surface (`--sidebar` or `--background`). Reserve multi-layer shadows exclusively for floating overlays (menus, popovers, command palettes, modals, toasts). **Supplied Linear Web reference screenshots take priority** if prose ambiguity could add unnecessary borders or boxes.
5. **Snappy, Zero-Bounce Motion:** Transitions complete in `100ms–140ms` (`160ms–180ms` for drawers/sheets) with `ease-out` curves. Never use bouncy overshoot springs on data surfaces, never animate monetary count-ups, and always honor `prefers-reduced-motion: reduce`.

---

## 2. Reference Modules (Load What You Need)

Read the matching reference file(s) before designing or coding a surface:

| Design Area | Reference File | What It Covers |
| :--- | :--- | :--- |
| **Colors, Themes & Surfaces** | [references/colors-and-surfaces.md](references/colors-and-surfaces.md) | Complete **Light + Dark** hex/CSS token tables, `#5E6AD2` accent scale, surface elevation tiers, `1px` border hierarchy, and WCAG-AA trading gain/loss/warning tokens |
| **Typography, Widths & Spacing** | [references/typography-and-spacing.md](references/typography-and-spacing.md) | `Inter` type scale (`11px`–`28px`), weights, tracking, `opsz 32` KPIs, mandatory `tabular-nums`, `4px` spacing grid, container max-widths, and border-radius scale |
| **Layouts, Shells & Panels** | [references/layouts-and-shells.md](references/layouts-and-shells.md) | Inset workspace frame, `224–264px` sidebar rail, stacked `40px` + `38px` headers, split master-detail + `240–460px` right inspector panels, `640px` settings columns, `736px` chat columns, and mobile/tablet drawers |
| **Buttons, Badges, Lists & Forms** | [references/buttons-and-controls.md](references/buttons-and-controls.md) | Linear button heights/variants, icon buttons, pill view tabs, `22px` metadata chips with `6px` status dots, `38px` grouped list rows, inputs, selects, switches, and bordered settings cards |
| **Modals, Menus, Charts & States** | [references/modals-menus-and-states.md](references/modals-menus-and-states.md) | Confirmation & form modals, dual-month date pickers, `⌘K` command & filter popovers (`28px` rows + shortcut hints), bottom-right toasts, line-art empty states, centered onboarding, and chart cards |
| **Animations & Micro-Interactions** | [references/motion-and-interactions.md](references/motion-and-interactions.md) | Duration/easing tokens, hover/press/focus-visible/`aria-busy` mechanics, keyboard shortcut hints, reduced motion, and strict anti-slop rules |

---

## 3. Quick Token Cheat Sheet (Light & Dark)

| Semantic Role | Light Mode | Dark Mode | Usage |
| :--- | :--- | :--- | :--- |
| **App outer frame / sidebar** | `#F4F5F8` | `#08090A` | Outer viewport background & left sidebar surface |
| **Main inset canvas** | `#FFFFFF` | `#101113` | Primary rounded workspace pane (`1px` border) |
| **Subtle card / group band** | `#FAFAFB` / `#F7F8FA` | `#141518` / `#16171A` | Settings cards, property cards, list group headers |
| **Elevated overlay / modal** | `#FFFFFF` | `#18191D` | Modals, command menus, filter popovers, toasts |
| **Row / control hover** | `#F2F3F6` | `#1A1C20` | Sidebar items, list rows, ghost buttons, menu items |
| **Active / selected neutral** | `#EBECEF` | `#202227` | Active sidebar item, selected list row, active view pill |
| **Primary hairline border** | `#E6E8EB` | `#222428` | Inset canvas border, card outlines, input borders |
| **Subtle internal divider** | `#ECEEF2` | `#1A1C20` | Between rows inside settings cards or list groups |
| **Primary ink** | `#171721` | `#F4F5F8` | Titles, primary row labels, numeric values |
| **Secondary ink** | `#3C3F46` | `#C8CBD2` | Form labels, active sub-controls, body prose |
| **Muted / metadata ink** | `#6B6F76` | `#8A8F98` | Timestamps, breadcrumbs, descriptions, shortcut hints |
| **Primary accent (Linear)** | `#5E6AD2` | `#5E6AD2` | Primary CTA buttons, active switches, focus rings |
| **Primary accent hover** | `#4F5BC3` | `#6E7AE2` | Hover state on `#5E6AD2` fills |
| **Destructive action** | `#E5484D` | `#E5484D` | Destructive modal buttons (`Delete`), critical errors |
| **Trading gain (text / soft)** | `#297A57` / `#ECF6F1` | `#3DD68C` / `rgba(61,214,140,0.12)` | Positive signed INR P&L (`+₹1,234.50`), complete status |
| **Trading loss (text / soft)** | `#C83E4D` / `#FDF0F2` | `#F26372` / `rgba(242,99,114,0.12)` | Negative signed INR P&L (`−₹1,234.50`) |
| **Warning / partial** | `#9A5B00` / `#FEF6E7` | `#F5A623` / `rgba(245,166,35,0.12)` | `Partial` / `Unknown P&L` badges & uncertainty notices |

---

## 4. Vayu Codebase Styling Integration Rules

When applying `vayu_design_skill` inside this repository:

1. **Respect the CSS layer order in `app/globals.css`:**
   `@layer theme, base, openui, legacy, components, utilities;` — never import unlayered third-party CSS outside `app/globals.css`.
2. **Scoped preflight awareness:** While `app/legacy.css` coexists, Tailwind preflight applies to `:is([data-slot], .tw, .tw *)`. Wrap new pure-Tailwind screens/containers in `.tw` or use `components/ui/*` primitives (`data-slot="..."`).
3. **Reuse & tune `shadcn/ui` primitives (`components/ui/*`):** Style via CSS variables and `cn()` class overrides rather than adding another UI library. Use `lucide-react` icons (`14px–16px`, `strokeWidth={1.75}` or `1.5`) to match Linear's crisp monochrome iconography.
4. **Preserve Vayu's domain display rules inside Linear layouts:**
   - Format money in INR (`₹`) with Indian grouping (`₹1,23,456.78`) and `tabular-nums`.
   - Always include `before charges` on realized P&L summaries and keep `Unknown P&L` / `No positions closed` explicit (never `₹0`).
   - Keep habit/rule ratios (`2/3`) in neutral/status chips visually separate from P&L gain/loss ink.

---

## 5. Pre-Ship Design Checklist

Before finishing any UI screen or component:

- [ ] **Both themes verified:** Every surface, border, icon, badge, and text hierarchy reads cleanly in **Light** and **Dark** mode with WCAG AA contrast (`≥ 4.5:1` text, `≥ 3:1` active control boundaries).
- [ ] **Linear proportions:** Sidebar/menu items `28px`, desktop buttons/inputs `28px–32px` (`44px` on `<768px`), radii `6px` on controls and `8px–12px` on panels/cards/modals.
- [ ] **Structural borders only (no box clutter):** No drop shadows on list rows or inline cards; `1px` crisp hairlines mark meaningful structural boundaries (canvas frame, grouped metric/settings containers, inputs, overlays, dividers) rather than wrapping clickable sidebar nav items, links, or dashed hints. User reference screenshots take priority over literal box interpretations.
- [ ] **Width discipline:** Full-bleed for dense lists/tables; `max-w-[640px]` centered for settings/forms; `max-w-[736px]` (`46rem`) centered for conversation/prose; container queries (`@container`) on resizable side panels.
- [ ] **Numeric alignment:** `tabular-nums` applied to all prices, P&L figures, quantities, dates, timestamps, and steppers (`2 / 5`).
- [ ] **Keyboard & motion:** Visible `focus-visible` ring (`#5E6AD2`), `aria-disabled`/`aria-busy` focus retention on async actions, `100–180ms` zero-bounce transitions, and `prefers-reduced-motion` respected.
