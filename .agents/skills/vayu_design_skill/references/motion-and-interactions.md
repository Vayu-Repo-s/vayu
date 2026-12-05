# Animations, Micro-Interactions, Keyboard UX & Anti-Slop Rules

Linear feels "instant" because animations **never block input**, **never overshoot**, and **complete under `180ms`**. Motion exists solely to clarify spatial origin (where a menu or drawer came from) and confirm tactile input.

### Verified Linear Web References (Mobbin)
- [Filter popover & shortcut hints (`F`, instant keyboard filtering)](https://mobbin.com/screens/ed670cda-0527-4716-a1a6-0159f12c4f42?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Cascading context menu & macOS shortcut glyphs (`⇧ P`, `⇧ R`)](https://mobbin.com/screens/ea0c3b2c-ecb7-4f3a-8c91-4b96acbec446?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Dark mode agent execution card — Quiet streaming log without flashy spinners](https://mobbin.com/screens/18191caa-a25c-4c43-a7d2-0f6e52b444b1?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Confirmation modal — Crisp centered overlay](https://mobbin.com/screens/c4e6a99e-5c6f-4d93-894a-f566b758608b?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)

---

## 1. Timing & Easing Tokens

```css
:root {
  --ease-linear-out: cubic-bezier(0.16, 1, 0.3, 1); /* Panels, drawers, modals */
  --ease-snappy: cubic-bezier(0.2, 0, 0, 1);        /* Buttons, switches, menus */

  --duration-instant: 80ms;   /* Row hover, active press */
  --duration-fast: 120ms;     /* Buttons, switches, focus rings, tabs */
  --duration-overlay: 140ms;  /* Popovers, dropdowns, command palette, modals */
  --duration-panel: 180ms;    /* Sidebar collapse, slide-over drawers, bottom sheets */
}
```

### Component Choreography Spec

| Surface / Interaction | Enter Transition | Exit Transition | Properties Animated |
| :--- | :--- | :--- | :--- |
| **List / Sidebar Row Hover** | `0ms`–`80ms` `ease-out` | `80ms` `ease-out` | `background-color`, `color` (snappy pointer tracking; zero lag) |
| **Buttons (`default`, `outline`)** | `100ms` `var(--ease-snappy)` | `100ms` | `background-color`, `border-color`, subtle `transform: scale(0.985)` on `:active` |
| **Toggle Switch** | `120ms` `var(--ease-snappy)` | `120ms` | `background-color` + thumb `translateX(14px)` |
| **Dropdown / Filter / `@` Menu** | `120ms` `var(--ease-linear-out)` from `opacity: 0; transform: scale(0.97) translateY(-2px)` | `90ms` `ease-in` to `opacity: 0; transform: scale(0.98)` | `opacity`, `transform` (`transform-origin` matched to trigger edge) |
| **Modal / Command Palette** | `140ms` `var(--ease-linear-out)` from `opacity: 0; transform: scale(0.97)` | `100ms` `ease-in` to `opacity: 0; transform: scale(0.985)` | `opacity`, `transform` (scrim fades `opacity` only) |
| **Sidebar / Right Panel / Sheet** | `180ms` `var(--ease-linear-out)` | `150ms` `ease-in` | `transform` (`translateX` / `translateY`) or desktop docked width |
| **Toast Notification** | `160ms` `var(--ease-linear-out)` from `opacity: 0; translateY(8px)` | `120ms` `ease-in` to `opacity: 0; translateY(4px)` | `opacity`, `transform` |
| **AI Running Status Line** | Subtle text luminance shimmer (`1.8s` linear loop) | Static muted text on completion | `background-position` only; disabled under `prefers-reduced-motion` |

---

## 2. Mandatory Reduced-Motion Contract

Every custom animation or keyframe **must** degrade cleanly when the OS requests reduced motion:

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

---

## 3. Focus, Keyboard-First UX & Async Busy Discipline

1. **Visible Keyboard Focus (`:focus-visible`):**
   - Never use `outline: none` without a replacement `:focus-visible` cue.
   - Standard control focus: `focus-visible:outline-none focus-visible:border-[#5E6AD2] focus-visible:ring-2 focus-visible:ring-[#5E6AD2]/35` (or `2px solid #5E6AD2` with `2px` offset on icon/row buttons).
2. **Focus Retention on Async Buttons:**
   - For in-place async actions (`Approve`, `Pin`, `Unpin`, `Undo`, `Stop`, `Save`), prefer `aria-disabled="true"` + `aria-busy="true"` (blocking repeat clicks in JS) over HTML `disabled` whenever losing keyboard focus would strand the user on `<body>`.
   - Swap button copy cleanly (`Save` → `Saving…`) without changing button width if practical, or show a crisp `13px` `1.5px`-stroke spinner inline.
3. **Focus Restoration:**
   - Closing any modal, drawer, bottom sheet, command menu, or inline chooser via `Escape` or `Close` **must** return focus to the exact trigger button that opened it.
4. **Shortcut Discoverability:**
   - Pair high-frequency actions (`⌘B` sidebar, `⌘K` command/chat, `/` commands, `@` mentions, `Esc` dismiss) with quiet `11px` muted shortcut hints inside tooltips and menus — never clutter primary button labels with `[⌘S]` brackets.

---

## 4. Strict Anti-Slop Ban List (Never Ship These)

To keep Vayu indistinguishable in craft from Linear Web, **never** introduce any of the following:

- **No Monetary Count-Up or Chart Sweep Animations:** Financial figures (`+₹12,450.00`) and P&L bars render immediately at their true value — never animate numbers rolling up from `0` or lines drawing left-to-right like a stock ticker game.
- **No Confetti, Trophies, Streaks, or Gamification:** A green trading day or kept rule limit is recorded calmly (`3/3 · Stopped at three`), never celebrated with fireworks.
- **No Bouncy Overshoot Springs on Data UI:** Never use elastic bounce (`cubic-bezier(0.34, 1.56, 0.64, 1)`) on modals, tables, dropdowns, or sidebars.
- **No AI Visual Slop:**
  - No indigo-to-pink gradient text headlines or glowing neon borders.
  - No `rounded-3xl` (`24px`) puffy cards nested inside puffy cards.
  - No thick `4px` colored left-border callout boxes (`border-l-4 border-blue-500 bg-blue-50`) — use `1px` neutral/subtle borders with a crisp `14px` semantic icon or `6px` dot instead.
  - No uppercase tracked-out eyebrow kickers (`OVERVIEW METRICS`) above every section.
  - No decorative pastel icon tiles (`36px` colored rounded squares behind every icon) in dense settings or tables.
