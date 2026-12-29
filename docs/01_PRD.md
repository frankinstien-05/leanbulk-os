# 01 — Product Requirements Document (PRD): LeanBulk OS

**Version:** 1.1  
**Status:** Production Deployed (`6c1a741` on `leanbulk-os.vercel.app`)  
**Target Stack:** Next.js 15 (App Router, TypeScript) + Supabase (PostgreSQL, Auth, RLS, Storage, Edge Functions) + Vercel Hobby (Free Tier) + Cloudflare Free Tier PQC TLS + Gemini API Free Tier (`gemini-flash-lite-latest` / `gemini-3.5-flash-lite`)

---

## 1. Executive Summary & Product Vision

**LeanBulk OS** is a private, installable Progressive Web App (PWA) built exclusively for **two allowlisted users** (the owner and one friend) with **100% isolated workspaces**. It replaces static fitness spreadsheets with an interactive, highly customizable athletic performance operating system styled as a **Swiss Editorial Performance Lab**.

The app unifies daily gamified habit execution, progressive-overload workout tracking, 16-week body-recomposition telemetry, biometric profiling, scheduled & ad-hoc nutrition tracking (including **photo-based AI calorie estimation**), monthly lean-bulk budgeting, gear checklists, scheduled push notifications, and a **live voice + chat AI Performance Coach** capable of both Confirm-First recommendations and undoable Autopilot plan adjustments—all engineered to run at **₹0/month on free tiers** with **post-quantum-ready security**.

### 1.1 Explicit Scope Boundaries & Non-Goals

- **In Scope:** Everything derived from `Lean_Bulk_Athletic_Daily_Goal_Tracker` and `fitness_budget_plan_updated` **except** gym discovery, plus biometric stat clocking, customizable units/increments, extra food text/image calorie logging, PWA offline gym-floor logging, Web Push notifications, and live Voice/Chat AI Coach.
- **Explicitly Out of Scope (Do Not Build):**
  - **No Gym Shortlist / Gym Directory / Gym Map Comparison** (explicitly excluded by product owner).
  - No public signup, social feed, or cross-user data sharing (the 2 users have 100% isolated data).
  - No paid SaaS tiers, Stripe billing, or paid third-party APIs.

---

## 2. User Personas & Access Model

| Persona | Profile & Needs | Data Isolation |
| :--- | :--- | :--- |
| **User A (Primary Owner)** | 21yo, 176 cm, 61.0 kg → 65.0 kg controlled lean bulk (+0.25 kg/wk), 9 AM–5 PM office schedule, ₹4,000–₹5,000/mo budget cap, 5-day athletic hypertrophy + Saturday functional split. | Strict private tenant (`auth.uid()` RLS on every table & storage object). |
| **User B (Invited Friend)** | Independent fitness goals, own biometrics, own customizable habits/splits/units/currency/budget, own AI Coach memory & audit log. | Strict private tenant; zero visibility into User A's data. |

---

## 3. Core Functional Requirements

### FR-1: Athlete Biometrics & Body Profile ("Clock Current Stats")
- Users can log and update their current physical profile at any time, stored as a timestamped biometric history:
  - **Core Stats:** Weight, Height, Age, Biological Sex (optional, for BMR accuracy), Body Type / Goal Phase (`Lean Bulk`, `Cut`, `Maintenance`, `Recomp`), Activity Multiplier, Target Weekly Weight Change Rate (default `+0.25 kg/wk`, fully customizable).
  - **Body Measurements:** Waist, Chest, Arms (L/R), Shoulders, Thighs (stored in `cm` canonically, displayed in user's preferred unit).
- **Auto-Calculations:** Mifflin-St Jeor BMR, estimated TDEE, recommended daily calorie target, and protein range, with manual override support.
- **AI Coach Binding:** Every biometric update is immediately readable by the AI Coach so recommendations (calorie surplus, macro adjustments, stall analysis, supplement readiness) always reflect current stats.

### FR-2: Universal Customization (Units, Increments, Habits, Splits)
- **Units System:** Per-user preferences for Weight (`kg` / `lb`), Height (`cm` / `ft+in`), Volume (`ml`/`L` vs `fl oz`), Body Measurements (`cm` / `in`), and Currency (`₹`, `$`, `€`, `£`). All canonical values are stored in metric/base units in PostgreSQL and converted cleanly at the presentation layer.
- **Customizable Weight Progression Increments:** Lift overload increments are **not hardcoded to `+2.5 kg`**. Users set a global default increment (e.g., `2.5 kg`, `1.25 kg`, `1.0 kg`, `5.0 kg`, or custom decimal) AND can override the increment per exercise (e.g., `+1.0 kg` for lateral raises, `+2.5 kg` for bench press, `+5.0 kg` for deadlifts).
- **Habit & XP Customization:** Users can edit habit names, XP weights, target values, and active status, or add/remove habits while preserving historical completion logs.

### FR-3: Daily Athlete Check-In, XP & Rank Engine
- **Default Seeded Habits (User A baseline — 115 XP/day max):**
  1. Workout / Rest Done (`25 XP`)
  2. Surplus `~2,850 kcal` (`20 XP`)
  3. Protein `~125g+` (`20 XP`)
  4. 5 Eggs + 500ml Milk (`10 XP`)
  5. 4:30 PM Pre-Gym Snack (`10 XP`)
  6. Mobility 5–10 min (`10 XP`)
  7. Hydration 3L+ (`5 XP`)
  8. Sleep 7.5–8 hrs (`15 XP`)
- **Scoring Formulas:**
  - `Daily XP = SUM(xp_value for completed habits)`
  - `Completion % = completed_count / total_active_habits_for_day`
  - **Day Ranks:** `S-Rank` (`>= 90%`), `A-Rank` (`>= 75%`), `B-Rank` (`>= 50%`), `Reset` (`< 50%`).
  - **Athlete Progression Tiers (Cumulative XP):**
    - `Lv 1: Rookie` (`0 – 399 XP`)
    - `Lv 2: Iron Apprentice` (`400 – 999 XP`)
    - `Lv 3: Lean Builder` (`1,000 – 1,999 XP`)
    - `Lv 4: V-Taper Athlete` (`2,000 – 3,499 XP`)
    - `Lv 5: Functional Beast` (`3,500+ XP`)
- **Daily Telemetry:** Auto-mapped Planned Session by day of week, Energy rating (`1–5`), Daily Note, and 30-day rolling consistency scorecard per habit.

### FR-4: Interactive Workout Logger & Double Progression
- **Seeded 7-Day Athletic Hypertrophy Split (Fully Editable):**
  - **Mon — Upper A (Strength/Width):** Flat Barbell/DB Bench Press (`3×6–10`), Pull-ups/Lat Pulldown (`3×8–12`), Seated DB Shoulder Press (`3×8–12`), Seated Cable Row (`3×8–12`), DB Lateral Raises (`3×12–15`), Barbell/EZ-Bar Biceps Curls (`2×10–12`), Triceps Rope Pushdowns (`2×10–12`).
  - **Tue — Lower A (Athletic/Quad):** Barbell Squat (`3×6–10`), Romanian Deadlift (`3×8–10`), Bulgarian Split Squats (`3×8–10/leg`), Standing Calf Raises (`3×12–15`), Plank (`3×45s`), Heavy Farmer Carries (`3×30m`).
  - **Wed — Active Rest:** 6–8k steps, full calories, 8h sleep.
  - **Thu — Upper B (Incline/Lats/Arms):** Incline DB Press (`3×8–12`), One-Arm DB Row (`3×8–12`), Cable/DB Lateral Raises (`3×15–20`), Face Pulls (`3×12–15`), Hammer Curls (`2×10–12`), Overhead Triceps Extension (`2×10–12`).
  - **Fri — Lower B (Posterior/Core):** Conventional/Trap Bar Deadlift (`3×5`), Walking Lunges (`3×10/leg`), Lying/Seated Leg Curl (`3×10–12`), Seated Calf Raises (`3×12–15`), Hanging Knee Raises (`3×10–15`).
  - **Sat — Athletic & Functional:** Sled push or Kettlebell swings (`4×15`) + Box jumps (`3×5`) + Jump rope (`5×1m`) + 5–10m mobility.
  - **Sun — Full Rest:** Meal prep & weekly budget review.
- **Double Progression Engine:** Tracks set-by-set weight and reps. When every working set hits the exercise's upper rep ceiling, prompts the user to increase next session's working weight by that exercise's **customizable overload increment** and logs PR milestones.

### FR-5: 16-Week Weight & Milestone Engine
- Configurable goal window (default 16 weeks, `61.0 kg -> 65.0 kg` at `+0.25 kg/wk`).
- Weekly morning fasted weigh-in log with auto-computed target weight, weekly delta, and automated coaching status:
  - `Too fast: trim slightly` if weekly gain `> 0.5 kg` (scaled proportionally if user sets a custom pace).
  - `Stalled 3 wks: add ~300 kcal` if 3-week cumulative gain `<= 0.1 kg`.
  - `On Track` otherwise, and `Goal Achieved` once target weight is reached.
- Tracks weekly overload-hit flag, budget adherence flag, and top lift PR note.

### FR-6: Daily Meal Schedule + Ad-Hoc Extra Food Logger (Text & Image Upload)
- **Scheduled Meal Timeline (9 AM–5 PM Office Default, Editable):** `6:45 AM` Wake & Hydrate, `7:45 AM` Breakfast, `1:00 PM` Office Lunch, `4:30 PM` Desk Pre-Gym Snack, `5:30 PM` Gym, `7:45 PM` Post-Gym Dinner, `9:45 PM` Warm Milk + Peanuts, `10:30 PM` Sleep, plus Saturday extra fuel cue (`+1 banana & 20g peanuts`).
- **Ad-Hoc Extra Food / Meal Logging (Two Modes):**
  1. **Text + Quantity Entry:** User enters natural text and quantity (e.g., `"2 idli + 1 bowl sambar"` or `"100g roasted chana"`). Server calls Gemini (`gemini-flash-lite-latest` with `gemini-3.5-flash-lite` fallback) to return itemized estimated `kcal`, `protein_g`, `carbs_g`, `fat_g`, and confidence level. User can adjust values before saving.
  2. **Image / Photo Upload:** User uploads or snaps a photo of any extra meal/snack (compressed client-side to WebP `<= 150 KB`, stored in private user-scoped Supabase Storage). Gemini multimodal vision estimates portion sizes and macros, returns editable line items, and saves on confirmation.
- **Automatic Daily Roll-Up:** All logged extra foods immediately add to today's running calorie and protein totals, updating progress bars and auto-completing (or highlighting) the daily Surplus & Protein habits when targets are met.

### FR-7: Monthly Budget Tracker & Gear Checklist
- **Monthly Budget (`₹4,000–₹5,000` Default Cap):** Editable line items (`Qty/Month × Unit Price`), seeded with Eggs (150 × ₹6.50), Milk (15L × ₹52), Bananas (75 × ₹5.50), Peanuts (1.8kg × ₹130), Soya Chunks (1.5kg × ₹130), Chicken (2.5kg × ₹260) = `₹3,246.50` + single editable Gym Monthly Fee (`₹1,350`, cap `₹1,500`) = `₹4,596.50` (`₹403.50` buffer).
- **One-Time Gear & Supplements Checklist:** Categorized by `Must`, `Useful`, `Later` (e.g., Creatine Monohydrate after 3 months), and `Skip` (mass gainers, BCAAs, pre-workout, gloves) with `Already Have` toggles and live remaining Low–High cost totals.

### FR-8: PWA Offline Gym-Floor Mode & Web Push Notifications
- Installable PWA (`manifest.webmanifest` + Service Worker).
- **Offline-First Sync:** Daily check-ins, workout sets, and water taps write to local IndexedDB immediately and sync to Supabase automatically on reconnect with last-write-wins timestamp resolution.
- **Scheduled Web Push Reminders (VAPID):** User-configurable reminders for Meals (`7:45 AM`, `1:00 PM`, `4:30 PM desk snack`, `7:45 PM`, `9:45 PM`), Hydration pacing (every 2 hrs during work hours), Workout (`5:15 PM` prep / `5:30 PM` session), and Sleep (`10:15 PM` wind-down), with quiet hours and 15-min snooze.

### FR-9: Live Interactive AI Performance Coach (Voice + Chat)
- **Voice + Text Interface:** Chat input + Voice button (browser Web Speech API STT/TTS across 4 free presets — `us_male`, `british_male`, `friday_female`, `calm_female` — plus optional `/api/coach/tts` HD audio, with structured Gemini `gemini-flash-lite-latest` / `gemini-3.5-flash-lite` tool-calling backend).
- **Workout Plan Validation & Progress Coaching:** Server-side code enforces split selection by training days, `10–16` weekly sets per major muscle (`2+` sessions, `<=10`/session), `5–8` non-duplicate exercises/day, `1–3 RIR`, rest times, progression rules, mandatory Confirm-First diff preview + Undo, and persistent per-weekday workout logs (`+7d` rollover with previous-week weight hints) read by Progress Coaching.
- **Dual Autonomy Mode (User Toggle in Settings):**
  - **Confirm-First (Default):** Proposes structured Action Cards showing exact before/after diffs; executes only on 1-tap `Confirm`.
  - **Autopilot Mode:** Executes approved low/medium-risk plan updates automatically and writes a pre-mutation snapshot to `ai_action_audit_log` so every action has a **1-click Undo**.
- **Core Intelligence Scenarios:**
  - *Budget Shortfall:* Detects low buffer or user stating `"I'm short ₹500 this month"` → calculates high-protein/₹ swaps (e.g., chicken → soya chunks + eggs) and updates `budget_items`.
  - *Progress & Biometric Adaptation:* Monitors 16-week weigh-ins, biometrics, and check-ins → detects 3-week stalls (`+300 kcal` recommendation), fast gain (`-150 kcal` trim), or 12-week consistency milestone (recommends adding Creatine from `Later` to active protocol).
  - *Workout & Fuel Adjustments:* Adjusts overload increments, suggests Saturday extra fuel, or logs extra food via voice (`"I just ate 2 banana and 30g peanuts"`).

---

## 4. Non-Functional Requirements

| Category | Requirement |
| :--- | :--- |
| **Cost** | 100% operational on **Free Tiers** (Vercel Hobby, Supabase Free, Cloudflare Free, Gemini API Free Tier). |
| **Security** | Post-Quantum hybrid TLS 1.3 (`X25519MLKEM768`) in transit, AES-256-GCM / hybrid ML-KEM-768 encryption for sensitive fields, closed 2-user allowlist, strict Supabase RLS, WebAuthn Passkeys + Argon2id. |
| **Performance** | LCP `< 1.8s` on 4G mobile; optimistic UI updates `< 50ms` for habit/set taps; client-side image compression before upload. |
| **Accessibility** | WCAG AA contrast (`>= 4.5:1`), full keyboard navigation, `prefers-reduced-motion` support. |
