# LeanBulk OS

**LeanBulk OS** is a private, mobile-first installable Progressive Web App (PWA) for daily athletic execution, progressive-overload training, body-recomposition telemetry, macro & monthly budget tracking, and live AI Performance Coaching — built exclusively for **two allowlisted users** on **₹0 / $0 free tiers** with a **Swiss Editorial Performance Lab** design system.

**Live Production Deployment:** `https://leanbulk-os.vercel.app`  
**Active Branch / Release:** `fix/qa-failures-and-motion` (latest build verified after commit `6c1a741`)

---

## Core Modules & Features

### 1. Today — Athlete Command Center (`/`)
- **Daily Check-In & XP/Rank Engine (`src/lib/scoring.ts`):** Customizable daily habits (`115 XP/day` default across Workout, Surplus, Protein, Eggs+Milk, Pre-Gym Snack, Mobility, Hydration, Sleep), energy rating (`1–5`), daily encrypted notes, and automated Day Ranks (`S-Rank >= 90%`, `A-Rank >= 75%`, `B-Rank >= 50%`, `Reset < 50%`).
- **Progression Tiers, Motion & Celebrations:** `Framer Motion` spring check-offs, shared motion tokens (`src/lib/motion-tokens.ts`), tactile/magnetic `MotionButton` (`>=44px` mobile touch targets), sliding tabs, animated currency counters, directional route transitions, morphing state icons, floating `+XP` popups, animated SVG completion ring, `S-Rank` rubber-stamp + geometric confetti, full-screen `Level-Up` editorial poster (`Lv 1 Rookie` → `Lv 5 Functional Beast`), Delete + 1-click Undo position-restoring toast (online & offline), mutable Web Audio chimes, and mobile haptics.
- **30-Day Scorecard Export (`src/components/scorecard/ScorecardExportButton.tsx`):** Downloads a crisp PNG scorecard styled from the currently active theme tokens (Light, Dark, or System).

### 2. Workout Lab (`/workout`)
- **Persistent 7-Day Weekday Cycle (`src/lib/workout-logs.ts`, `src/lib/offline-queue.ts`):**
  - Every set entry `(date, exerciseId, setNumber, weightKg, reps, rpe, done)` persists immediately across `localStorage`, serialized IndexedDB storage, and authenticated Supabase `workout_sets` (with `keepalive: true` on Done/Unlog toggles for rapid mobile pull-to-refresh).
  - Each weekday (`MON`–`SUN`) retains its completed checkboxes and weights for the active 7-day cycle in local calendar time until that same weekday next week (`+7d`), then resets checkboxes cleanly while displaying `Last X` hints (`LAST (YYYY-MM-DD): weight × reps`) matched by exercise ID or canonical name.
  - Historical workout sets are never deleted during plan edits or swaps (retired exercises are marked `is_active = false` rather than deleted).
- **4-Quality Periodized Training (`src/lib/training-engine.ts`):** Exercises tagged and ordered as `power` → `strength` → `hypertrophy` (+ `mobility` pre/post prep), with checkable dynamic warm-ups, potentiation ramps, cooldown blocks, weekly hard-set distribution strip (`CHEST`, `BACK`, `DELTS`, `QUADS`, `HAMSTRINGS`, `ARMS`), customizable per-exercise overload increments, barbell plate calculator, 1-tap busy-gym swaps, and a timestamp-based background-resilient Rest Timer with Wake Lock + system notification support.

### 3. Fuel & Office Meal Timeline (`/fuel`)
- **Meal Schedule & Extra Food Logger (`src/components/food/ExtraFoodLogger.tsx`, `src/lib/gemini/food-vision.ts`):** Daily meal schedule blocks plus fast natural-language or camera/gallery food logging (client-side WebP compression `<= 150 KB` → private `meal-photos` Supabase Storage → structured Gemini JSON macro estimation with confidence disclaimers) that automatically rolls extra calories and protein into daily totals and auto-completes Surplus/Protein habits.

### 4. Body & 16-Week Milestones (`/body`)
- **Athlete Biometrics & Real TDEE (`src/lib/plan-regeneration.ts`):** Timestamped history (`weight`, `height`, `age`, `body_fat_pct`, body circumferences, goal rate, BMR/TDEE) continuously injected into AI Coach telemetry, plus 16-week Recharts trajectory tracking with automated 3-week stall (`+300 kcal`) and fast-gain (`> 0.5 kg/wk`) alerts and private progress snapshots.

### 5. Budget & Gear Ledger (`/ledger`)
- Editable monthly food-extra line items, gym monthly fee cap, remaining budget buffer tracking, and one-time gear/supplement readiness checklist (`Must`, `Useful`, `Later`, `Skip`) — with **no gym shortlist/directory** by product design.

### 6. Live AI Performance Coach (`src/components/coach/CoachDrawer.tsx`, `src/app/api/coach/chat/route.ts`)
- **Gemini API Free Tier + Web Speech Voice:** Runs on `@google/genai` (`gemini-flash-lite-latest` primary with `gemini-3.5-flash-lite` fallback) plus browser STT/TTS with 4 unlimited free voice presets (`us_male`, `british_male`, `friday_female`, `calm_female`) and optional `/api/coach/tts` HD synthesis. Supports multi-image chat uploads (`meals`, `equipment`, `physique`) and dedicated gym-equipment photo plan generation (`/api/coach/equipment-plan`).
- **Enforced Workout Plan Validation (`src/lib/workout-plan-validator.ts`):**
  - Pre-generation intake gate asks for missing details (`training days`, `experience`, `equipment`, `injuries`, `session length`) and rejects unrealistic schedules (e.g., full-body hypertrophy in 10 min/week).
  - Structural code validator enforces split matching (`2–3: Full Body`, `4: Upper/Lower`, `5–6: UL+PPL` / `PPL×2`), `10–16` weekly hard sets per major muscle across `2+` sessions (`<= 10` per muscle per session), `5–8` unique exercises per session fitting session duration limits, zero same-day duplicates, `1–3 RIR`, rest times, progression rules, and targeted `patch_split` edits that leave untouched days and logged history intact.
  - Invalid drafts trigger up to 4 server-side retries with exact per-muscle exercise diagnostics and are **never saved**; valid plans always show a structured before/after diff preview (`Workout plan approval diff`) requiring confirmation and supporting 1-click Undo via `ai_action_audit_log`.
- **Progress Coaching:** Uses real logged `workout_sets` history (`buildWorkoutProgressionSummary`) to report lift trends and suggest next weights/reps per each exercise's progression rule without auto-modifying plans; explicitly states when no logged working sets exist yet.
- **Autonomy & Guardrails:** Supports `Confirm-First` vs `Autopilot` (`ai_autonomy_mode`, with workout plan changes always Confirm-First), clamped safety nutrition bounds, and `ai_action_audit_log` 1-click Undo.

### 7. Security, PQC & Offline PWA (`/settings`, `src/lib/crypto/`, `public/sw.js`)
- **Closed 2-User Access:** PostgreSQL `BEFORE INSERT ON auth.users` allowlist trigger (`allowed_users`) + forced RLS (`auth.uid() = user_id`) on every table and private storage path.
- **Post-Quantum Defense-in-Depth:** Server-side `AES-256-GCM` encryption (`user_id` AAD) for notes & BYOK Gemini keys (`src/lib/crypto/aes-gcm.ts`), client-exportable hybrid `@noble/post-quantum` `ml_kem768` + `AES-256-GCM` `.lbos.enc` backups (`src/lib/crypto/pqc-envelope.ts`), strict CSP/HSTS headers (`next.config.ts`), Zod input validation on every Route Handler, zero-flicker theme initialization, interactive 6-tab App Tour (`AppTourModal.tsx`), and Service Worker `leanbulk-os-v7` offline + VAPID Web Push handling.

---

## Tech Stack

| Layer | Choice |
| :--- | :--- |
| **Framework & Language** | Next.js 15 (App Router), React 19, TypeScript 5.8 |
| **Styling & Motion** | Tailwind CSS 3.4, Framer Motion 12, Lucide Icons, Recharts |
| **Database, Auth, Storage, Cron** | Supabase PostgreSQL (RLS), Supabase Auth, Private Storage (`meal-photos`), Deno Edge Function (`dispatch-reminders`) |
| **AI & Vision** | `@google/genai` (`gemini-flash-lite-latest` primary, `gemini-3.5-flash-lite` fallback) + browser Web Speech API |
| **Cryptography** | Node WebCrypto AES-256-GCM + `@noble/post-quantum` (`ml_kem768`) |
| **Offline & Notifications** | Service Worker (`public/sw.js`, `leanbulk-os-v7`), IndexedDB (`idb`), `web-push` (VAPID) |
| **Hosting** | Vercel Hobby Plan + Cloudflare Free Plan TLS 1.3 (`X25519MLKEM768`) |

---

## Project Structure

```text
leanbulk-os/
├── docs/                                # Architecture, PRD, Stitch, AI & PQC specs
├── public/
│   ├── manifest.webmanifest             # Installable PWA manifest
│   └── sw.js                            # Service Worker (leanbulk-os-v7) + Web Push actions
├── supabase/
│   ├── migrations/001..013_*.sql        # Schema, RLS, storage/cron, 4-voice, workout & cleanup upgrades
│   ├── seed.sql                         # Baseline athlete seed
│   └── functions/dispatch-reminders/    # Edge Function for scheduled VAPID notifications
├── src/
│   ├── app/
│   │   ├── (auth)/login/page.tsx        # Allowlisted email/password + magic link login
│   │   ├── (dashboard)/
│   │   │   ├── page.tsx                 # Today Command Center
│   │   │   ├── workout/page.tsx         # Workout Lab & 7-Day Weekday Log Engine
│   │   │   ├── fuel/page.tsx            # Meal Timeline & Extra Food Logger
│   │   │   ├── body/page.tsx            # Athlete Biometrics & 16-Week Milestones
│   │   │   ├── ledger/page.tsx          # Monthly Budget & Gear Checklist
│   │   │   └── settings/page.tsx        # Units, Increments, Voices, Timers, PQC Backup
│   │   └── api/                         # Zod-validated Route Handlers (bootstrap, workouts, food, coach, push, backup)
│   ├── components/                      # Swiss UI primitives, motion, CoachDrawer, ExtraFoodLogger, Tour
│   └── lib/
│       ├── crypto/                      # aes-gcm.ts, pqc-envelope.ts
│       ├── gemini/                      # client.ts, tools.ts, system-prompt.ts, food-vision.ts, equipment-vision.ts, voice-presets.ts
│       ├── store/AppDataProvider.tsx    # Unified offline-first client state + bootstrap/sync engine
│       ├── offline-queue.ts             # IndexedDB mutation queue & multi-date workout log store
│       ├── workout-logs.ts              # 7-day local weekday cycle, rollover hints & progress trends
│       ├── workout-plan-validator.ts    # Structural split validation, deduplication & safe patching
│       ├── training-engine.ts           # 4-quality exercise ordering, warmup/cooldown blocks
│       ├── scoring.ts                   # XP, Ranks, Levels, Stall/Overload calculations
│       └── units.ts                     # Canonical SI <-> kg/lb, cm/ft+in, ml/oz conversion
├── tests/
│   ├── unit/                            # Vitest unit tests (scoring, units, voice, workout logs & validator, upgrades)
│   ├── security/rls.test.ts             # Cross-user isolation & ML-KEM-768 envelope tests
│   └── e2e/                             # Playwright end-to-end UI regression suites
├── next.config.ts                       # Strict CSP, HSTS & security headers
└── package.json
```

---

## Local Setup & Environment

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:** Copy `.env.example` to `.env.local` and fill in your credentials (never commit `.env.local`):
   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<supabase-anon-key>
   NEXT_PUBLIC_VAPID_PUBLIC_KEY=<vapid-public-key>
   NEXT_PUBLIC_APP_URL=http://localhost:3000

   SUPABASE_SERVICE_ROLE_KEY=<supabase-service-role-key>
   GEMINI_API_KEY=<google-ai-studio-api-key>
   APP_MASTER_KEY_256B=<64-hex-char-key>
   VAPID_PRIVATE_KEY=<vapid-private-key>
   VAPID_SUBJECT=mailto:<owner-email>
   ```
3. **Apply Supabase database migrations (`001`–`013`) & seed allowlisted users:**
   Push `supabase/migrations/001` through `013` via `supabase db push` or the Supabase SQL Editor, deploy `supabase/functions/dispatch-reminders`, and seed allowlisted user rows in `public.allowed_users`.
4. **Run the development server:**
   ```bash
   npm run dev
   ```
   > If `NEXT_PUBLIC_SUPABASE_ANON_KEY` is omitted or left as the `.env.example` placeholder locally, the UI runs in isolated local preview mode backed by `localStorage` + IndexedDB without mutating production data.

---

## Scripts & Verification

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest run (45 unit & security/PQC tests across 8 files)
npm run build       # next build (compiles all 28 app & API routes)
npm run test:e2e    # playwright test (13 E2E tests across core-flows, motion, upgrades & qa-fixes)
```

---

## Recent Release History

- **Branch `fix/qa-failures-and-motion` (QA Fixes, Auth Lockdown & Phases 1–4 Motion Polish)**
  - Removed Partner Pulse (`/api/partner`, `supabase/migrations/013_remove_partner_pulse.sql`) and locked down all `/api/*` endpoints to return `401` when unauthenticated (`when isSupabaseConfigured()`), plus enforced `30/hr` per-user rate limiting on `/api/coach/tts`.
  - Fixed duplicate bootstrap seeding via `inflightSeedByUser` lock + `bootstrapInFlightRef` coalescing, non-fatal `HTTP 400` inline validation notices (`UndoToast`) & input clamping, RFC `crypto.randomUUID()` client IDs with UUID `upsert` persistence (`/api/food/log`, `/api/settings`, `/api/ledger`), `add_meal_block` persistence + chronological `block_time` sorting, pre-hydration theme persistence guard, and deterministic Coach budget-swap tool enforcement (`/api/coach/chat`).
  - Added Phases 1–4 motion & mobile UX (`src/lib/motion-tokens.ts`, `MotionButton.tsx` press/magnetic/tooltips, `SlidingTabs.tsx`, `AnimatedMoney.tsx`, `MorphIcon.tsx`, `PageTransition.tsx` forward/back route slides, `ExpandableSection.tsx`, `UndoToast.tsx` item Delete+Undo position restore online & offline, responsive `360–430px` `>=44px` tap targets, and `1440px` stacked `/ledger` & `2x2` `/` telemetry layouts).
  - Verified with `tsc --noEmit` (`0` errors), `vitest run` (`8` files / `45` tests), `npm run build` (`28` routes), `playwright test` (`13/13` tests including `tests/e2e/qa-fixes-and-motion.spec.ts`), and live Chromium browser retest.
- **`6c1a741` (`fix: persist weekday workout logs, enforce plan editing rules, and progress coaching`)**
  - Replaced volatile single-day workout drafts with persistent per-`(date, exerciseId, setNumber)` logging (`src/lib/workout-logs.ts`, `src/lib/offline-queue.ts`), local weekday-cycle rollover (`+7d` resets checkboxes with `Last X` hints), `keepalive` mobile sync on set completion/removal, retired-exercise name joins in `/api/bootstrap`, and deterministic SSR date initialization (`src/lib/store/AppDataProvider.tsx`, `src/lib/seed/default-snapshot.ts`).
  - Enforced server-side workout plan generation/editing rules (`src/lib/workout-plan-validator.ts`), structured retry loop with per-muscle exercise diagnostics (`src/app/api/coach/chat/route.ts`, `src/lib/gemini/tools.ts`), mandatory Confirm-First diff previews (`src/components/coach/CoachDrawer.tsx`), and data-grounded Progress Coaching.
  - Updated active Gemini models to `gemini-flash-lite-latest` (primary) and `gemini-3.5-flash-lite` (fallback), bumped PWA cache to `leanbulk-os-v7` in `public/sw.js`, and added unit suites `tests/unit/workout-logs.test.ts` and `tests/unit/workout-plan-validator.test.ts`.
- **`67282d6` (`feat: initial LeanBulk OS release`)**
  - Full-stack Swiss Editorial PWA, Supabase schema/RLS/cron push notifications, PQC hybrid backup export, Food Vision & Equipment Vision pipelines, 8-item upgrades, and Playwright/Vitest verification suites.

---

## Architecture & Specification Docs (`/docs`)

- [00_STITCH_FRONTEND_SPEC.md](./docs/00_STITCH_FRONTEND_SPEC.md) — Swiss Editorial design tokens, animations, and 7 core views.
- [01_PRD.md](./docs/01_PRD.md) — Product requirements, XP/rank formulas, 16-week stall/fast-gain rules, workout/meal/budget baselines.
- [02_SYSTEM_ARCHITECTURE_AND_DB_SCHEMA.md](./docs/02_SYSTEM_ARCHITECTURE_AND_DB_SCHEMA.md) — Next.js + Supabase schema (`001`–`013`), RLS policies, and Route Handler contracts.
- [03_AI_COACH_AND_VISION_SPEC.md](./docs/03_AI_COACH_AND_VISION_SPEC.md) — Gemini Coach, voice presets, plan validator, Progress Coaching, and Food/Equipment Vision.
- [04_SECURITY_PQC_AND_FREE_TIER_DEPLOYMENT.md](./docs/04_SECURITY_PQC_AND_FREE_TIER_DEPLOYMENT.md) — PQC TLS / AES-256-GCM / ML-KEM-768 backup security, CSP/HSTS, and Free-Tier deployment checklist.
- [05_ANTIGRAVITY_EXECUTION_PLAN.md](./docs/05_ANTIGRAVITY_EXECUTION_PLAN.md) — Repository layout, build milestones M1–M7, post-release fixes, and verification gates.
- [leanbulk_os_design_system.md](./docs/leanbulk_os_design_system.md) — Visual design system reference.
