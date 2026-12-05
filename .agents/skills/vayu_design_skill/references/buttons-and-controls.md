# Buttons, Badges, List Controls & Form Inputs

Linear's controls feel effortless because they are **compact (`28px–32px` on desktop)**, **lightly bordered (`1px`)**, **crisp (`6px` radius)**, and **medium-weight (`500`)** rather than bulky marketing pills.

### Verified Linear Web References (Mobbin)
- [Issue list — View-tab pills, toolbar icon buttons & `22px` row metadata chips](https://mobbin.com/screens/fd1b4d88-f021-49a3-98af-4cd3a87e1d29?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Inline initiative card — `Cancel` ghost + `#5E6AD2` `Create` action & attribute chips](https://mobbin.com/screens/f2e7538e-b21c-4933-a5d2-4e4c31853e88?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Create customer modal — 2-column `32px` inputs, selects & footer buttons](https://mobbin.com/screens/884ec36e-0aef-464e-863c-49ef977d6371?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Notification settings — `#5E6AD2` toggle switches & grouped setting rows](https://mobbin.com/screens/fbb07294-5214-4769-97e0-f2bd9f8cb36a?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [Preferences (Dark) — Dark selects (`#1C1D20`), switches & row dividers](https://mobbin.com/screens/c968b3b2-82a5-4044-8e4a-0bec5683dec5?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)
- [SLA rule builder — Condition chips & compact `Save` button](https://mobbin.com/screens/9b54854c-530f-4f7a-aa79-a5b95730be85?utm_source=antigravity&utm_medium=ai-assistant&utm_source_platform=mcp)

---

## 1. Button Size Scale

| Size Token | Desktop Height | Mobile (`<768px`) | Padding & Typography | Icon Size | Where Used |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`xs`** | `24px` (`h-6`) | `36px`–`44px` hit area | `px-2 text-[12px] font-medium gap-1 rounded-[5px]` | `12px–13px` | Inline row actions (`Undo`, `Pin`, `Clear filter`) |
| **`sm` (Linear Default)** | **`28px` (`h-7`)** | `44px` (`min-h-11`) | `px-2.5 text-[12.5px] font-medium gap-1.5 rounded-md` | `14px` | Header bars, filter bars, inline composer actions, card headers |
| **`default`** | **`32px` (`h-8`)** | `44px` (`min-h-11`) | `px-3 text-[13px] font-medium gap-1.5 rounded-md` | `15px` | Modal footers (`Cancel` / `Save`), form submissions (`Log trade`) |
| **`lg` (Onboarding / Auth)** | `36px` (`h-9`) | `44px` (`h-11`) | `px-4 text-[13.5px] font-medium gap-2 rounded-md` | `16px` | Signed-out sign-in card & centered onboarding primary CTA |
| **`icon-sm` / `icon`** | `26px–28px` (`size-7`) | `44px` (`size-11`) | Square `rounded-md`, centered glyph | `14px–15px` | Sidebar search/collapse, header stepper `↑↓`, panel toggles |

> **Radius note:** Standard workspace and form buttons use `rounded-md` (`6px`). Linear also uses `rounded-full` pills specifically on **view-switcher sub-tabs** (`All issues`, `Active`, `Backlog`) and **empty-state / compact modal primary pills** (`Create new issue`). Do not mix random `12px` and `16px` button radii on the same screen.

---

## 2. Button Variants (Light & Dark)

| Variant | Visual Spec (Light Mode) | Visual Spec (Dark Mode) | When to Use |
| :--- | :--- | :--- | :--- |
| **Primary (`default`)** | `bg-[#5E6AD2] text-white border border-[#4F5BC3] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_1px_2px_rgba(15,17,21,0.08)] hover:bg-[#4F5BC3]` | `bg-[#5E6AD2] text-white border border-[#6E7AE2]/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] hover:bg-[#6E7AE2]` | **At most one primary CTA per surface/dialog** (`Save`, `Approve`, `Log trade`, `Upload & Import`) |
| **Secondary / Outline (`outline`)** | `bg-white text-[#1D1F24] border border-[#DFE1E6] shadow-[0_1px_1px_rgba(0,0,0,0.03)] hover:bg-[#F4F5F8] hover:border-[#D4D7DE]` | `bg-[#1C1D21] text-[#E2E4E9] border border-[#292B30] hover:bg-[#24262B] hover:border-[#34373E]` | Default workhorse action (`Cancel`, `Edit`, `Download Excel`, `Refresh`, select triggers) |
| **Subtle (`secondary`)** | `bg-[#F2F3F6] text-[#2B2D33] border border-transparent hover:bg-[#E8EAEF]` | `bg-[#1C1D21] text-[#D0D3DA] border border-transparent hover:bg-[#24262B]` | Quiet secondary controls (`Not now`, inline card actions) |
| **Ghost (`ghost`)** | `bg-transparent text-[#6B6F76] hover:bg-[#F2F3F6] hover:text-[#171721]` | `bg-transparent text-[#8A8F98] hover:bg-[#1A1C20] hover:text-[#F4F5F8]` | Toolbar icons, sidebar toggles, row overflow `•••`, modal `×` |
| **Destructive (`destructive`)** | `bg-[#E5484D] text-white border border-[#DC3E42] hover:bg-[#DC3E42]` | `bg-[#E5484D] text-white border border-[#F2555A]/40 hover:bg-[#F2555A]` | Confirmed permanent actions inside dialogs (`Delete execution`, `Delete note`) |

---

## 3. Sub-Header View Tabs & Metadata Chips

### Sub-Header View Pills (`All` · `Active` · `Backlog`)
- Height: `26px` (`h-[26px]`), `px-2.5`, `rounded-full` (or `rounded-md`), `text-[12.5px]`, `gap-1` between tabs.
- **Active tab:** `bg-[var(--accent-active)] text-foreground font-medium border border-[var(--border)]` (`#EBECEF` fill + `#E0E2E7` border in light; `#202227` fill + `#2C2E35` border in dark).
- **Inactive tab:** `bg-transparent text-muted-foreground font-normal border border-transparent hover:text-foreground hover:bg-[var(--accent)]`.

### Row Metadata Chips & Status Dots
- Height: **`22px`** (`h-[22px]`), `px-2`, `rounded-full`, `border border-[var(--border)]`, `bg-[var(--card-elevated)]`, `text-[12px] text-muted-foreground`, `inline-flex items-center gap-1.5`.
- **Category / Status Dot:** `size-1.5` (`6px`) `rounded-full` inside the left of the chip:
  - Active / Complete / On-track: `#30A46C`
  - In progress / Warning / Partial: `#E5A000`
  - Feature / Rule / Primary: `#5E6AD2`
  - Over-limit / Loss / Urgent: `#E5484D`
  - Neutral / Archived: `#8A8F98`

---

## 4. Form Inputs, Selects, Textareas & Switches

### Text Inputs & Compact Selects
- **Height:** `32px` (`h-8`) on desktop (`36px` in auth/onboarding cards; `44px` on `<768px`).
- **Surface & Border:** `rounded-md` (`6px`), `bg-[var(--input-background)]` (`#FFFFFF` light / `#121316` dark), `border border-[var(--input)]` (`#DFE1E6` light / `#292B30` dark), `px-2.5`, `text-[13px]` (`16px` on `<768px`), placeholder `text-[var(--subtle-foreground)]`.
- **Focus State:** `border-[#5E6AD2] ring-2 ring-[#5E6AD2]/20 outline-none` (no thick `4px` browser default halo).
- **Invalid State:** `border-[#E5484D] ring-2 ring-[#E5484D]/15` + `12px text-[#C83E4D] dark:text-[#F26372]` inline message `4px` below the field (`aria-invalid="true"`, `aria-describedby`).
- **Labels:** `12px` `font-medium text-[var(--secondary-foreground)]` positioned `6px` above the field in vertical forms, or `13px font-medium text-foreground` left-aligned inside horizontal grouped settings cards.

### Linear Toggle Switch
- **Track:** `34px × 20px` (`w-[34px] h-5 rounded-full p-0.5 transition-colors duration-120`).
  - Unchecked: `#D4D7DE` (light) / `#32353C` (dark).
  - Checked: **`#5E6AD2`** (both light and dark).
- **Thumb:** `16px × 16px` (`size-4 rounded-full bg-white shadow-xs transition-transform duration-120`), translating `14px` on check.

### Grouped Settings Cards (`General` / `Notifications` / `Preferences`)
- Wrap related setting rows inside a single container: `rounded-lg border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--border-subtle)]`.
- Each row (`px-4 py-3.5 flex items-center justify-between gap-6`):
  - **Left:** `13px font-medium text-foreground` label + optional `12.5px text-muted-foreground` single-line description `2px` underneath.
  - **Right (`shrink-0`):** Compact `30px–32px` select (`w-auto min-w-[140px]`), `32px` text input (`w-[220px]`), or `#5E6AD2` switch.
