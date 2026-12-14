# 00 — Google Stitch Frontend Specification: LeanBulk OS (Swiss Editorial Performance Lab)

> **Target Agent:** Google Stitch (UI/Frontend Design & Component Generation)  
> **Companion Stack:** Next.js (App Router, TypeScript), Tailwind CSS, Framer Motion, Lucide Icons, Recharts  
> **Design Philosophy:** Swiss Editorial Performance Lab — crisp archival paper & carbon ink surfaces, bold grotesque typography, hairline architectural grids, tactile hard-offset shadows, high-legibility tabular telemetry, and joyful micro-animations. **Zero generic purple/blue AI gradients, zero glassmorphism bloat, zero college-project boilerplate.**

---

## 1. Ready-to-Paste Stitch Master Prompt

Paste the block below alongside this document into Google Stitch to establish the exact design language:

```text
Design a mobile-first, installable PWA fitness tracker and daily athlete check-in web app called "LeanBulk OS" in a "Swiss Editorial Performance Lab" aesthetic.

Visual System:
- Dual theme: Warm Archival Paper Light Mode (#F5F3EE canvas, #FFFFFF cards, #EDEAE2 secondary, #141413 ink text, #1A1917 1.5px solid borders, 3px 3px 0 #1A1917 hard offset shadows) AND Carbon Ink Dark Mode (#121210 canvas, #1A1A17 cards, #24231F secondary, #F2EFE9 ink text, #3A3832 borders, 3px 3px 0 #000000 shadows).
- Accent Signals: International Editorial Red (#D9381E light / #FF5436 dark) for primary CTAs, streaks, and S-Rank stamps; Forest Green (#1C6E42 light / #34D399 dark) for completed habits and on-track targets; Amber (#B86B00 / #FBBF24) for budget/weight warnings.
- Typography: Space Grotesk (bold uppercase/tight display headers), Inter (clean UI copy), JetBrains Mono with tabular-nums (all XP, weights, calories, macros, timers, and currency).
- Radii: Sharp architectural 2px to 4px corners. Never use blurry glassmorphism or purple AI glow.
- Motion & Delight: Tactile spring check-offs, floating +XP popups, animated SVG completion rings, geometric S-Rank stamp celebrations, full-screen Editorial Level-Up poster modal, and smooth bottom-sheet drawers for the Live Voice/Chat AI Coach and Extra Food Photo/Text Logger.
- Important Exclusion: Do NOT include any gym directory or gym shortlist screen.
```

---

## 2. Design Tokens & Theme Specification

### 2.1 Color System (WCAG AA/AAA Verified)

| Token | Light Mode (Archival Paper) | Dark Mode (Carbon Ink) | Usage |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F5F3EE` | `#121210` | Page background |
| `--bg-surface` | `#FFFFFF` | `#1A1A17` | Primary cards & panels |
| `--bg-subtle` | `#EDEAE2` | `#24231F` | Secondary blocks, habit rows, inputs |
| `--border-ink` | `#1A1917` | `#3A3832` | `1.5px` solid structural borders |
| `--text-primary` | `#141413` | `#F2EFE9` | Headlines, body, primary telemetry |
| `--text-muted` | `#5C5A54` | `#A39F95` | Labels, metadata, helper cues |
| `--accent-primary` | `#D9381E` | `#FF5436` | Primary CTAs, S-Rank stamp, active nav |
| `--accent-primary-fg` | `#FFFFFF` | `#121210` | Text on primary accent |
| `--signal-success` | `#1C6E42` | `#34D399` | Checked habits, on-track weight, PRs |
| `--signal-warn` | `#B86B00` | `#FBBF24` | Budget near cap, fast weight gain |
| `--signal-danger` | `#C62828` | `#F87171` | Over budget, missed critical block |
| `--shadow-hard` | `3px 3px 0 #1A1917` | `3px 3px 0 #000000` | Tactile card & CTA elevation |

### 2.2 Typography Scale

| Role | Font Family | Weight | Size (Mobile / Desktop) | Rules |
| :--- | :--- | :--- | :--- | :--- |
| Display / Page Title | `Space Grotesk` | 700 | `24px` / `32px` | Tracking `-0.025em`, tight line-height `1.1` |
| Section Header | `Space Grotesk` | 700 | `16px` / `18px` | Uppercase micro-kicker above or bold title |
| Telemetry KPI | `JetBrains Mono` | 700 | `28px` / `36px` | `font-variant-numeric: tabular-nums` |
| Micro Label / Badge | `JetBrains Mono` | 600 | `11px` | Uppercase, tracking `+0.06em` |
| Body / Form Cue | `Inter` | 400–500 | `14px` | Line-height `1.5` |

### 2.3 Spatial & Component Rules

- **Border Weight:** `1.5px solid var(--border-ink)` on all cards, inputs, and buttons.
- **Tactile Press Interaction:** Interactive buttons translate `(2px, 2px)` on `:active` while reducing `--shadow-hard` to `1px 1px 0`, mimicking a physical mechanical keycap.
- **Density:** Maximum 2 columns on mobile KPI strips, 4 columns on desktop (`>=1024px`). Generous `16px–20px` internal card padding.
- **Navigation Architecture:**
  - **Mobile (`<768px`):** Fixed bottom tab bar (5 tabs: `Today`, `Workout`, `Fuel`, `Body`, `Ledger`) + floating tactile **AI Coach Mic/Chat Pill** anchored bottom-right above the tab bar.
  - **Desktop (`>=768px`):** Left vertical Swiss editorial rail (`240px`) with active red indicator bar + right slide-over **AI Coach Drawer** (420px wide).

---

## 3. Interactive Motion & Motivational Animation Choreography

All animations use `framer-motion` spring physics (`stiffness: 420, damping: 28`) and automatically degrade to instant fades when `prefers-reduced-motion: reduce` is enabled. Include a **Sound & Haptics toggle** in Settings (Web Audio API subtle synthesized clicks/chimes + `navigator.vibrate([15])` on mobile).

| Trigger Event | Animation Choreography | User Motivation Payoff |
| :--- | :--- | :--- |
| **Habit Check-Off** | Checkbox scales `0.85 -> 1.12 -> 1.0`, crisp ink checkmark draws via SVG `pathLength`, row border flashes `--signal-success`, and a floating `+25 XP` mono tag rises `-24px` and fades out over `650ms`. | Immediate physical satisfaction on every daily habit tap. |
| **Daily Completion Ring** | SVG radial stroke animates smoothly with spring interpolation; inner percentage rolls up numerically (`75% -> 88% -> 100%`). | Visual pull to close the final 1–2 habits before bed. |
| **S-Rank Day Unlocked (`>=90%`)** | Red editorial rubber-stamp badge (`S-RANK`) slams down from `scale: 2.2, rotate: -14deg` to `scale: 1, rotate: -4deg` with subtle card recoil + crisp Swiss geometric confetti (squares, lines, triangles in `#D9381E`, `#141413`, `#1C6E42` — never childish party streamers). | Makes 90%+ consistency feel like an official lab certification. |
| **Athlete Rank Level-Up** | Full-screen Swiss Editorial Poster overlay slides in (`LV 3 • LEAN BUILDER UNLOCKED`), animated XP bar sweeps past threshold, displays new rank milestone description, dismissible via tactile `"LOCK IT IN"` button. | Celebrates major multi-week milestones (400 / 1,000 / 2,000 / 3,500 XP). |
| **Double Progression Overload** | When user logs top rep ceiling on all target sets, an inline banner springs open: `"REP CEILING HIT — BUMP +[custom increment] NEXT SESSION"` with a 1-tap `Accept New Target` button that flashes a gold/green PR badge. | Reinforces progressive overload right on the gym floor. |
| **Extra Food Photo Scan** | Editorial viewfinder grid overlay sweeps vertically across the uploaded meal photo while Gemini Vision analyzes, then sequentially reveals each detected food item row with macro counters counting up into today's daily surplus bar. | Turns ad-hoc meal logging into a fast, rewarding 5-second loop. |
| **AI Coach Action Applied** | Confirm-First card flips into a stamped `"APPLIED • AUDIT #ID"` state with an inline `Undo` countdown pill; in Autopilot mode, a crisp top-right editorial toast slides in with 1-click `Undo`. | Builds trust in AI autonomy without visual noise. |

---

## 4. Screen-by-Screen UI Blueprint (7 Core Views + Global Drawers)

### View 1: Today — Athlete Command Center (Default Route `/`)

1. **Top Editorial Header:**
   - Date (`THU, 10 DEC 2026`), current weekday session pill (`UPPER B • INCLINE/LATS/ARMS`), Light/Dark toggle icon, Notification bell (with active reminder count), Settings gear icon.
   - Offline Sync Status Chip (shows `SYNCED` in muted mono, or `OFFLINE QUEUE: 2` in amber when logging without gym Wi-Fi).
2. **4-Card Telemetry Strip:**
   - **Total XP & Athlete Rank:** e.g., `790 XP`, `Lv 2: Iron Apprentice`, animated progress bar to next tier (`210 XP to Lv 3`).
   - **Today's Check-In Score:** `90 / 115 XP`, SVG ring, live Day Rank stamp (`S-RANK` / `A-RANK` / `B-RANK` / `RESET`).
   - **Weight & 16-Week Goal:** Latest fasted weight vs target (`61.8 / 65.0 kg` or `lb` per user unit), weekly pace badge (`On Track` / `Stalled 3 wks` / `Too fast`).
   - **Monthly Budget Guard:** `₹4,597 / ₹5,000` (currency customizable), remaining buffer bar (`₹403 left`).
3. **Interactive Daily Habit Checklist (Customizable):**
   - 8 default habits from the user's tracker (with `+ Add Habit` and `Edit XP/Targets` button):
     - Workout / Rest Done (`+25 XP`)
     - Surplus Target e.g., `~2,850 kcal` (`+20 XP`) — **auto-ticks or shows live progress bar from Scheduled Meals + Extra Food Logs**
     - Protein Target e.g., `~125g+` (`+20 XP`) — **auto-updates from logged food**
     - 5 Eggs + 500ml Milk (`+10 XP`)
     - 4:30 PM Pre-Gym Snack (`+10 XP`)
     - Mobility 5–10 min (`+10 XP`)
     - Hydration 3L+ (`+5 XP`) — includes quick `+250ml / +500ml` tap pills
     - Sleep 7.5–8 hrs (`+15 XP`)
   - Footer row: **Energy Rating (1–5 segmented tactile buttons)** + **Daily Field Note** input.
4. **Habit Consistency Scorecard & 30-Day Heatmap:**
   - Compact horizontal bar chart per habit showing `Days Hit` and `Consistency %`, plus a 30-day Swiss square grid colored by Day Rank (`S / A / B / Reset`).

### View 2: Workout Lab (`/workout`)

1. **Weekly Split Selector Strip:** `MON Upper A` | `TUE Lower A` | `WED Active Rest` | `THU Upper B` | `FRI Lower B` | `SAT Athletic` | `SUN Full Rest` (user can edit/reorder days & exercises).
2. **Active Session Logger:**
   - Exercise cards showing target `Sets × Reps`, form cue note, last session weight, and **customizable overload increment badge** (e.g., `+2.5 kg` by default, editable per exercise to `+1.0`, `+1.25`, `+2.5`, `+5.0`, or any custom number in `kg` or `lb`).
   - Set-by-set interactive table: Set #, Previous, Weight input (with `-` / `+` increment stepper using that exercise's custom increment), Reps input, RPE optional tag, and tactile `Done` check button.
   - **Integrated Rest Timer Pill:** Auto-starts countdown (`90s` / `120s` customizable) when a set is checked off, with subtle vibration + chime at `0:00`.
   - **Double Progression Banner:** Automatically highlights when all working sets hit the top rep ceiling and offers 1-tap target bump for the next session.
3. **Finish Session CTA:** Logs workout, auto-checks the daily `"Workout / Rest Done (+25 XP)"` habit, and triggers PR confetti if any exercise beat prior best.

### View 3: Fuel, Office Timeline & Extra Food Logger (`/fuel`)

1. **Live Daily Macro & Calorie Telemetry Bar:**
   - Two crisp horizontal gauges: **Calories** (`e.g., 2,420 / 2,850 kcal`) and **Protein** (`118 / 125g`), clearly splitting `Planned Meals` + `Extra Food Logged`.
2. **Quick-Add Extra Food Card (Text OR Photo Upload):**
   - **Mode A — Type Food + Quantity:** Single fast input (`"2 masala dosa + 1 cup filter coffee"` or `"150g paneer bhurji"`) + `Estimate & Log` button.
   - **Mode B — Snap / Upload Food Photo:** Camera / file upload dropzone + optional portion hint note → runs Gemini Vision scan animation → displays editable itemized breakdown (Food item, Qty, kcal, Protein g, Carbs g, Fat g, Confidence badge) → `Confirm & Add to Today`.
   - Logged extra foods appear in an editable **Today's Extra Intake** list where users can tweak quantities or delete entries, immediately recalculating today's calorie & protein totals.
3. **Daily Meal & Office Timeline (Customizable):**
   - Vertical editorial timeline seeded with the 9–5 office routine (`6:45 AM Wake & Hydrate`, `7:45 AM Breakfast`, `1:00 PM Office Lunch`, `4:30 PM Pre-Gym Desk Snack`, `5:30 PM Gym`, `7:45 PM Post-Gym Dinner`, `9:45 PM Milk + Peanuts`, `10:30 PM Sleep`).
   - Each block has a 1-tap `Eaten / Done` check, bell toggle for push reminders, and a Saturday callout chip (`+1 banana & 20g peanuts` on Saturday athletic days).

### View 4: Body & 16-Week Milestones (`/body`)

1. **Clock Current Stats (Biometrics Command Card):**
   - Clean editable form + quick-log modal for **Current Weight**, **Height**, **Age**, **Body Type / Goal Phase** (Lean Bulk / Maintenance / Cut), **Activity Level**, **Weekly Target Rate** (e.g., `+0.25 kg/wk`, customizable), and **Body Measurements** (Waist, Chest, Arms, Shoulders, Thighs).
   - Displays auto-calculated **BMR**, **TDEE**, **Recommended Surplus kcal**, and **Protein Range**, with an indicator showing `"Synced with AI Coach"`.
2. **16-Week Trajectory Chart (Recharts):**
   - Dual-line Swiss chart: Dashed ink line (`Target Weight Trajectory`) vs solid International Red line (`Actual Morning Fasted Weight`), with milestone markers.
   - Automated Status Alert Banner:
     - `On Track` (green)
     - `Too fast (>0.5 kg/wk): trim slightly` (amber)
     - `Stalled 3 wks (<=0.1 kg gain): add ~300 kcal` (red + 1-tap `"Ask AI Coach to Adjust Plan"` CTA).
3. **Weekly Weigh-In Log Table:** Week #, Date, Weight, Target, Weekly Delta, Status badge, Overload Hit toggle, Budget Adherence toggle, Top Lift PR / Note.

### View 5: Budget & Gear Ledger (`/ledger`)

> **Strict Exclusion:** No Gym Shortlist, no gym map links, no gym comparison table.

1. **Monthly Lean Bulk Budget Board:**
   - Editable **Target Budget** (`₹4,500`), **Hard Max Cap** (`₹5,000`), and **Gym Monthly Fee** line item (`₹1,350`, editable single number).
   - Editable Food Extras table (Item, Unit, Qty/Month, Unit Price, Auto Monthly Cost, Macro Note) — seeded with Eggs, Milk, Bananas, Peanuts, Soya Chunks, Chicken.
   - Live Buffer Meter: Remaining vs Hard Max, `Within Budget` / `Over Budget` stamp, and 1-tap `"Ask AI Coach to Optimize Budget"` button.
2. **One-Time Gear & Supplements Checklist:**
   - Filter tabs: `All` | `Must` | `Useful` | `Later` | `Skip`.
   - Each item has a tactile `Already Have` checkbox, rationale note, Est. Low–High price, and live footer totals for **Remaining To Buy (Low–High)**.

### View 6: Live AI Performance Coach (Global Floating Drawer / Full-Screen Mobile Sheet)

1. **Header:** Status dot, `"AI PERFORMANCE COACH"`, and live **Autonomy Mode Switch**: `Confirm-First` vs `Autopilot (Undoable)`.
2. **Proactive Insights Strip:** Dismissible context pills generated from live stats (e.g., `"Week 3 Weight Stall Detected"`, `"₹403 Budget Buffer — Optimize?"`, `"12 Weeks Consistent: Creatine Ready"`).
3. **Chat & Action Card Stream:**
   - Crisp editorial message blocks (no bubble clutter).
   - **Action Proposal Cards** (when Confirm-First): Shows exact diff (`Before -> After`), rationale tied to user's biometrics/budget, and tactile `Confirm Change` / `Dismiss` buttons.
   - **Autopilot Execution Cards** (when Autopilot): Shows stamped `AUTO-APPLIED` badge + `Undo` button linked to audit log.
4. **Input Bar (Voice + Chat + Quick Photo):**
   - Text input + **Hold/Tap Voice Mic Button** (animated Swiss horizontal bar waveform while listening/speaking, live transcript preview, mutable TTS voice playback) + Camera icon to drop a meal photo directly into the coach.

### View 7: Customization & Settings Modal (`/settings`)

- **Units System:** Weight (`kg` / `lb`), Height (`cm` / `ft+in`), Fluid (`ml`/`L` vs `oz`), Measurements (`cm` / `in`), Currency (`₹`, `$`, `€`, `£`).
- **Default Overload Increment:** Global default (`+2.5`, `+1.25`, `+1.0`, `+5.0`, or custom) + note that individual exercises can override.
- **Habit & XP Editor:** Rename habits, reorder, change XP weights, add/archive habits, customize Rank thresholds.
- **Notifications & Reminders:** Enable PWA Push, customize times for Meal blocks, Hydration interval (e.g., every 2 hours during 9 AM–5 PM), Workout reminder, and Sleep wind-down + Quiet Hours.
- **AI Coach Preferences:** Confirm-First vs Autopilot toggle, Voice TTS on/off, Optional BYOK Gemini API Key field (encrypted), View & Undo AI Action Audit History.
- **Appearance & Motion:** Archival Paper Light / Carbon Ink Dark, Sound Effects toggle, Haptics toggle, Reduced Motion toggle.
- **Data & Security:** Export JSON backup, Passkey management, Active sessions.
