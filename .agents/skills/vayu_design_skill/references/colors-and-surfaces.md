# Colors, Themes & Surface Hierarchy

Linear's visual calm comes from **strict surface layering**, **crisp `1px` structural hairline borders**, and keeping **95% of pixels neutral** so the `#5E6AD2` indigo-violet accent and semantic status indicators carry immediate meaning in both **Light** and **Dark** modes. Reserve `1px` borders for meaningful structural containers (inset canvas, grouped metric/settings containers, inputs, tables, dialogs, section dividers) — keep sidebar nav rows, sidebar footers, ghost toolbar icons, and inline disclosure triggers borderless on their parent surface. Supplied Linear Web reference screenshots take priority.

### Verified Linear Web References (Mobbin)
- [Issue list — Light mode inset shell & surface hierarchy](https://mobbin.com/screens/fd1b4d88-f021-49a3-98af-4cd3a87e1d29?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Issue list — Dark mode surface, group headers & metadata pills](https://mobbin.com/screens/e142df2a-3527-499c-8f81-1b715947ac0c?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [General settings — Light mode grouped cards & toast](https://mobbin.com/screens/fea37c46-ab06-4d46-86c7-333ffb0db455?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Preferences — Dark mode grouped cards, `#5E6AD2` switches & selects](https://mobbin.com/screens/c968b3b2-82a5-4044-8e4a-0bec5683dec5?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Active issues board — Dark mode elevated cards & status dots](https://mobbin.com/screens/720724d3-f686-457f-8c00-fa7efa409b12?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Project overview — Dark mode timeline diff & semantic status pill](https://mobbin.com/screens/267d16a1-982b-4479-85b5-22294fdab01a?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)

---

## 1. Surface Elevation Ladder (4 Tiers)

Never stack arbitrary gray shades. Every screen uses at most four elevation tiers:

| Tier | Role | Light Hex | Dark Hex | Border & Shadow Rule |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 0 — App Frame** | Outer viewport & left sidebar rail | `#F4F5F8` | `#08090A` | Flat, zero shadow; frames the inset workspace |
| **Tier 1 — Main Canvas** | Inset rounded workspace pane, split detail pane | `#FFFFFF` | `#101113` | `1px solid` (`#E6E8EB` light / `#1E2024` dark), `8px–10px` outer radius, optional ultra-faint `0 1px 2px rgba(0,0,0,0.03)` |
| **Tier 2 — Subtle Container** | Grouped settings cards, right-side property cards, list group bands, composer box | `#FAFAFB` (cards) / `#F7F8FA` (group bands) | `#141518` (cards) / `#151619` (group bands) | `1px solid` (`#EAECEF` light / `#222428` dark), zero drop shadow |
| **Tier 3 — Floating Overlay** | Modals, `⌘K` command menu, filter/context popovers, floating toasts | `#FFFFFF` | `#18191D` | `1px solid` (`#E2E4E9` light / `#292B30` dark) + crisp multi-layer elevation shadow |

---

## 2. Complete Light & Dark Token Specification

Use these exact CSS custom properties in `:root` (Light) and `.dark` (Dark) so `shadcn/ui` primitives, Tailwind utilities, and custom surfaces stay synchronized:

```css
:root {
  /* Surfaces */
  --app-frame: #f4f5f8;
  --background: #ffffff;
  --foreground: #171721;

  --card: #fafafb;
  --card-elevated: #ffffff;
  --card-foreground: #171721;

  --popover: #ffffff;
  --popover-foreground: #171721;

  --sidebar: #f4f5f8;
  --sidebar-foreground: #2b2d33;
  --sidebar-muted: #6b6f76;
  --sidebar-hover: #ecedf1;
  --sidebar-accent: #e5e7ec;
  --sidebar-accent-foreground: #171721;
  --sidebar-border: #e6e8eb;

  /* Interactive Neutrals */
  --secondary: #f2f3f6;
  --secondary-hover: #e8eaef;
  --secondary-foreground: #1d1f24;

  --muted: #f7f8fa;
  --muted-foreground: #6b6f76;
  --subtle-foreground: #8a8f98;

  --accent: #f2f3f6;
  --accent-active: #ebecef;
  --accent-foreground: #171721;

  /* Hairlines & Inputs */
  --border: #e6e8eb;
  --border-subtle: #eceef2;
  --input: #dfe1e6;
  --input-background: #ffffff;

  /* Linear Primary Accent (Indigo-Violet) */
  --primary: #5e6ad2;
  --primary-hover: #4f5bc3;
  --primary-active: #444fb3;
  --primary-soft: rgba(94, 106, 210, 0.10);
  --primary-foreground: #ffffff;
  --link: #4f5bc3;
  --ring: #5e6ad2;

  /* Destructive & Status Semantics */
  --destructive: #e5484d;
  --destructive-hover: #dc3e42;
  --destructive-soft: #fdf0f2;

  /* Vayu Trading Semantics (WCAG AA >= 4.5:1 for text on white) */
  --gain: #297a57;
  --gain-mark: #30a46c;
  --gain-soft: #ecf6f1;

  --loss: #c83e4d;
  --loss-mark: #e5484d;
  --loss-soft: #fdf0f2;

  --warning: #9a5b00;
  --warning-mark: #e5a000;
  --warning-soft: #fef6e7;

  /* Charts (Linear Indigo + Harmonized Series) */
  --chart-1: #5e6ad2;
  --chart-2: #26b5ce;
  --chart-3: #30a46c;
  --chart-4: #e5a000;
  --chart-5: #e5484d;
  --chart-grid: #efeff2;
  --chart-area: rgba(94, 106, 210, 0.14);
}

.dark {
  /* Surfaces */
  --app-frame: #08090a;
  --background: #101113;
  --foreground: #f4f5f8;

  --card: #141518;
  --card-elevated: #18191d;
  --card-foreground: #f4f5f8;

  --popover: #18191d;
  --popover-foreground: #f4f5f8;

  --sidebar: #08090a;
  --sidebar-foreground: #d0d3da;
  --sidebar-muted: #8a8f98;
  --sidebar-hover: #141518;
  --sidebar-accent: #1c1d21;
  --sidebar-accent-foreground: #f4f5f8;
  --sidebar-border: #1e2024;

  /* Interactive Neutrals */
  --secondary: #1c1d21;
  --secondary-hover: #24262b;
  --secondary-foreground: #e2e4e9;

  --muted: #151619;
  --muted-foreground: #8a8f98;
  --subtle-foreground: #62666d;

  --accent: #1a1c20;
  --accent-active: #202227;
  --accent-foreground: #f4f5f8;

  /* Hairlines & Inputs */
  --border: #222428;
  --border-subtle: #1a1c20;
  --input: #292b30;
  --input-background: #121316;

  /* Linear Primary Accent (Indigo-Violet) */
  --primary: #5e6ad2;
  --primary-hover: #6e7ae2;
  --primary-active: #525ec4;
  --primary-soft: rgba(94, 106, 210, 0.18);
  --primary-foreground: #ffffff;
  --link: #828fff;
  --ring: #5e6ad2;

  /* Destructive & Status Semantics */
  --destructive: #e5484d;
  --destructive-hover: #f2555a;
  --destructive-soft: rgba(229, 72, 77, 0.14);

  /* Vayu Trading Semantics (WCAG AA >= 4.5:1 on #101113 / #141518) */
  --gain: #3dd68c;
  --gain-mark: #30a46c;
  --gain-soft: rgba(61, 214, 140, 0.12);

  --loss: #f26372;
  --loss-mark: #e5484d;
  --loss-soft: rgba(242, 99, 114, 0.12);

  --warning: #f5a623;
  --warning-mark: #f5a623;
  --warning-soft: rgba(245, 166, 35, 0.12);

  /* Charts */
  --chart-1: #6e7ae2;
  --chart-2: #26b5ce;
  --chart-3: #3dd68c;
  --chart-4: #f5a623;
  --chart-5: #f26372;
  --chart-grid: rgba(255, 255, 255, 0.06);
  --chart-area: rgba(110, 122, 226, 0.18);
}
```

---

## 3. Elevation Shadows (Overlays Only)

Do **not** apply shadows to table rows, sidebar cards, or inline settings groups. Use shadows exclusively on Tier 3 floating layers:

- **Dropdown / Popover / Command Menu (`--shadow-popover`):**
  - Light: `0 4px 16px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.04)`
  - Dark: `0 8px 28px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.06)`
- **Modal Dialog (`--shadow-modal`):**
  - Light: `0 16px 48px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.06)` over backdrop `rgba(15, 17, 21, 0.28)`
  - Dark: `0 20px 56px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.08)` over backdrop `rgba(0, 0, 0, 0.60)`
- **Bottom-Right Toast (`--shadow-toast`):**
  - Light: `0 4px 12px rgba(0, 0, 0, 0.08)`
  - Dark: `0 6px 20px rgba(0, 0, 0, 0.50)`

---

## 4. Color Discipline & Anti-Patterns

1. **Status Dots Over Full-Pill Rainbows:** Like Linear's label chips (`• Research`, `• Feature`, `• Documentation` in [Dark Issue List](https://mobbin.com/screens/e142df2a-3527-499c-8f81-1b715947ac0c?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)), render category/tag badges on neutral surfaces (`#FFFFFF`/`#1C1E22` with `1px` neutral border) using a `6px` colored circle for category identity rather than flooding every chip background with saturated pastel fills.
2. **Signed P&L vs. Neutral Metadata:**
   - Complete positive P&L uses `--gain` (`+₹1,234.50`); complete negative P&L uses `--loss` (`−₹1,234.50`); exact `₹0.00` uses neutral `--foreground`.
   - `Unknown P&L` and `Partial` badges use `--warning` ink (`#9A5B00` light / `#F5A623` dark).
   - `Buy` / `Sell` execution side labels and daily rule/habit ratios (`2/3`) stay neutral or use small `6px` status dots — never paint an entire execution row green or red.
3. **No Gradient Text or Glowing Borders:** Never use indigo-to-purple gradient headlines, neon box-shadows around cards, or frosted glassmorphism over dense data tables.
