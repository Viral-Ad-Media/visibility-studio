# Visibility Studio — Interface Design System

## Direction & Feel
- **Persona & Context:** Agency founders, web designers, and local SEO outbound operators working between client calls. They need immediate legibility over batch visibility audits, prospect opportunity scores, verified public emails, homepage redesign mockups, and Calendly booking conversions.
- **Aesthetic:** Precision outbound radar — workbench-dense, high-contrast telemetry on calm slate-ink surfaces (`ink-950` → `ink-900` → `ink-800`) with inverted crisp light mode (`slate-50` → `white` → `slate-100`).
- **Signature Elements:**
  1. **Pipeline Conversion Yield Bars** (`Businesses Audited → High-Priority Gaps → Verified Emails → Drafts Ready → In Campaigns → Booked / Won`) with `tabular-nums` counts and conversion percentages.
  2. **Live Engine Telemetry Pills & Progress Bars** (`cyan-400` active indicator + `<AutoRefresh />` polling only while jobs are in flight).

## Color & Surface Architecture
- **Tokens (`app/globals.css`):** Semantic RGB channel variables (`--ink-950`..`--ink-600`, `--slate-50`..`--slate-950`) that invert automatically under `:root.light` so utility classes (`bg-ink-900`, `border-ink-700`, `text-slate-100`) adapt across dark and light themes without `dark:` duplication.
- **Elevation Scale:**
  - Canvas: `bg-ink-950`
  - Primary card / sidebar: `bg-ink-900 border border-ink-700`
  - Inset well / mobile stat strip / input: `bg-ink-950/50 border border-ink-800` (cards) or `bg-ink-800 border border-ink-700` (inputs)
  - Raised hover / active nav / popover: `bg-ink-800` (`shadow-xl` / `shadow-2xl` reserved strictly for floating menus and modals)
- **Semantic Accents (~60/30/10 restraint):**
  - `indigo-400` / `indigo-600`: Primary brand action, active navigation icon, focus ring
  - `cyan-400`: Active background engine jobs & verified contact telemetry
  - `rose-400` / `red-400`: High-priority prospect website gaps & destructive/error states
  - `amber-400`: Queued jobs, pending team invites, trial countdown
  - `emerald-400`: Ready assets, connected integrations, booked/won conversions

## Depth, Radius & Spacing
- **Depth Strategy:** Whisper-quiet `1px` borders (`border-ink-700` outer cards, `divide-ink-800` internal row dividers) for in-flow layout; layered elevation shadows only on overlays (`TopBar` menus, `NewAuditModal`).
- **Spacing Grid:** `4px` base unit (`gap-1.5` 6px micro, `gap-2` 8px compact, `gap-4` 16px component grid, `gap-6` / `space-y-6` 24px page sections). Cockpit pages always fill full remaining viewport width (`w-full` inside `CockpitShell` `px-4 py-6 sm:px-6 lg:px-8`) with no artificial `max-w-*` clamps.
- **Concentric Border Radius Scale:**
  - Badges & inline preset chips: `rounded-md` (`6px`) or `rounded-full` (status pills)
  - Buttons, inputs & nav items: `rounded-lg` (`8px`)
  - Segmented tab bars (`p-1` + `rounded-lg` children) & cards: `rounded-xl` (`12px`)
  - Modal dialogs (`p-5` / `p-6` + `rounded-lg` controls): `rounded-2xl` (`16px`)

## Typography Hierarchy
- **Typefaces:** `Hanken Grotesk` (`--font-sans`) for UI & headings (`letter-spacing: -0.015em`, `text-wrap: balance`); `JetBrains Mono` (`--font-mono`, `.tabular`) for costs and numeric telemetry.
- **Four-Tier Hierarchy:**
  1. **Page / KPI Hero:** `text-2xl` (`24px`) or `text-3xl` (`30px`) `font-bold text-slate-100` (`tabular-nums` on metrics)
  2. **Section / Row Title:** `text-sm`–`text-base` `font-semibold text-slate-100`
  3. **Body / Control Copy:** `text-xs`–`text-sm` `text-slate-300` / `text-slate-400` (`text-wrap: pretty`)
  4. **Eyebrow / Metadata:** `text-[11px] font-medium uppercase tracking-wider text-slate-500`

## Navigation & Layout Patterns
- **Cockpit Shell (`components/CockpitShell.tsx`, `components/Nav.tsx`, `components/TopBar.tsx`):**
  - Sticky `w-56` left sidebar (`hidden md:flex`, slide-over dialog on mobile) organized into **Overview** (`/app`), **Pipeline** (`Audits`, `Campaigns`, `Contacts`, `Emails`), and **Workspace** (`Referrals`, `Audit trail`, `Settings`), plus conditional superadmin `Admin`.
  - Creation flows (such as **New audit**) live in modal dialogs triggered from page headers — never as standalone sidebar links.
  - Sticky `h-14` top bar holds workspace switcher, trial/credit balance pills, `Notifications` popover, transition-suppressed `ThemeToggle`, and `Profile` menu.

## Reusable Component Contracts
- **`NewAuditModal`** — `rounded-2xl border border-ink-700 bg-ink-900 max-w-xl` · quick example chips · `10/20/35/50` count presets · `Escape` + backdrop close + body scroll-lock + `overscroll-contain`.
- **`AuditsList`** — client search (`h-9 pl-9 pr-8 rounded-lg`) + segmented `tablist` (`rounded-xl p-1`) + responsive table-card hybrid (`lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1.3fr)_9.5rem]` on desktop; 4-column `bg-ink-950/50 border-ink-800 rounded-lg` inset stat strip on mobile).
- **`StatusBadge`** — `px-2.5 py-1 rounded-full border text-xs font-medium` with leading `h-1.5 w-1.5` semantic dot + text label (never color alone).

## Motion & Accessibility Rules
- Name exact transitioned properties (`transition-colors duration-150`, `transition-transform duration-150`) — never `transition-all`.
- Gate spatial movement (`motion-safe:group-hover:translate-x-0.5`) behind `prefers-reduced-motion: no-preference`.
- Suppress CSS transitions for one frame during theme switches (`ThemeToggle.tsx`).
- Every overlay (`dialog`, `menu`) supports `Escape` dismissal, outside-click dismissal, ARIA labelling, and `overscroll-behavior: contain`.
