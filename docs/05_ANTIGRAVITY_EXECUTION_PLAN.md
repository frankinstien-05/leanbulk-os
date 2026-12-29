# 05 — Antigravity SDLC Execution Plan & Build Playbook

> **Target Agent:** Google Antigravity (Autonomous Full-Stack Engineering & Verification)  
> **Inputs:** `00_STITCH_FRONTEND_SPEC.md` (plus exported Stitch UI components), `01_PRD.md`, `02_SYSTEM_ARCHITECTURE_AND_DB_SCHEMA.md`, `03_AI_COACH_AND_VISION_SPEC.md`, `04_SECURITY_PQC_AND_FREE_TIER_DEPLOYMENT.md`

---

## 1. Recommended Repository Structure

```text
leanbulk-os/
├── README.md                      # Live project overview, setup, tests, and release summary
├── docs/                          # Updated product, architecture, AI, security, UI & execution specs
├── public/
│   ├── manifest.webmanifest       # PWA install metadata (Swiss Editorial icons)
│   └── sw.js                      # Service Worker (leanbulk-os-v7 offline cache + Web Push actions)
├── supabase/
│   ├── migrations/
│   │   ├── 001_initial_schema.sql
│   │   ├── 002_rls_policies.sql
│   │   ├── 003_storage_and_cron.sql
│   │   ├── 004_allow_zero_unset_biometrics.sql
│   │   ├── 005_grant_authenticated_table_privileges.sql
│   │   ├── 006_add_tour_completed.sql
│   │   ├── 007_performance_indexes_and_storage_cleanup.sql
│   │   ├── 008_push_delivery_and_voice_prefs.sql
│   │   ├── 009_pro_suite_features.sql
│   │   ├── 010_four_voices_and_clean_hydration.sql
│   │   ├── 011_final_four_free_voices.sql
│   │   └── 012_eight_item_upgrades.sql
│   ├── seed.sql                   # Seeds allowlisted baseline setup
│   └── functions/
│       └── dispatch-reminders/    # Deno Edge Function for VAPID Web Push
├── src/
│   ├── middleware.ts              # Supabase session cookie refresh & route gating
│   ├── app/
│   │   ├── (auth)/login/          # Allowlisted email/password + magic link login
│   │   ├── (dashboard)/
│   │   │   ├── page.tsx           # Today: Athlete Command Center & Daily Check-In
│   │   │   ├── workout/page.tsx   # Workout Lab & Persistent 7-Day Weekday Log Engine
│   │   │   ├── fuel/page.tsx      # Office Meal Timeline + Extra Food Text/Photo Logger
│   │   │   ├── body/page.tsx      # Clock Current Stats (Biometrics) + 16-Wk Milestones
│   │   │   ├── ledger/page.tsx    # Monthly Budget + Gear Checklist (NO Gym Shortlist)
│   │   │   └── settings/page.tsx  # Units, Increments, Voices, Timers, AI Mode, PQC Export
│   │   └── api/
│   │       ├── bootstrap/route.ts
│   │       ├── checkin/toggle/route.ts
│   │       ├── workouts/log-set/route.ts
│   │       ├── biometrics/route.ts
│   │       ├── food/estimate-text/route.ts
│   │       ├── food/estimate-image/route.ts
│   │       ├── food/log/route.ts
│   │       ├── ledger/route.ts
│   │       ├── plan/regenerate/route.ts
│   │       ├── settings/route.ts
│   │       ├── backup/export/route.ts
│   │       ├── coach/chat/route.ts
│   │       ├── coach/equipment-plan/route.ts
│   │       ├── coach/tts/route.ts
│   │       ├── coach/actions/[id]/confirm/route.ts
│   │       ├── coach/actions/[id]/undo/route.ts
│   │       └── push/{subscribe,test,action}/route.ts
│   ├── components/                # swiss/, motion/, coach/, food/, body/, review/, scorecard/, tour/, pwa/
│   └── lib/
│       ├── supabase/              # server.ts, client.ts, middleware.ts
│       ├── crypto/                # aes-gcm.ts + pqc-envelope.ts (@noble/post-quantum ML-KEM-768)
│       ├── store/                 # AppDataProvider.tsx
│       ├── workout-logs.ts        # 7-day weekday cycle resolution, rollover hints & progress summary
│       ├── workout-plan-validator.ts # Structural plan validation, deduplication & safe patching
│       ├── training-engine.ts     # 4-quality exercise ordering, warmup & cooldown generation
│       ├── plan-regeneration.ts   # Deterministic calorie/macro & TDEE safety-clamped engine
│       ├── intelligence.ts        # Fatigue/deload detection, plate calculator & swaps
│       ├── units.ts               # Canonical SI <-> kg/lb, cm/ft-in, ml/oz conversion
│       ├── scoring.ts             # Pure deterministic XP, Day Rank, Level, Stall & Overload math
│       ├── offline-queue.ts       # IndexedDB mutation queue & multi-date workout log persistence
│       └── gemini/                # client.ts, tools.ts, system-prompt.ts, food-vision.ts, equipment-vision.ts, voice-presets.ts
├── tests/
│   ├── unit/                      # Vitest: scoring, intelligence, voice-presets, workout-logs, workout-plan-validator, motion-phase1, upgrades
│   ├── security/rls.test.ts       # Cross-user isolation, 401 auth gate, Partner Pulse exclusion & ML-KEM-768 PQC backup verification
│   └── e2e/                       # Playwright: core-flows, motion-phase1, upgrades-8-items, qa-fixes-and-motion specs
├── next.config.ts                 # Strict CSP, HSTS, security headers & optimizePackageImports
└── package.json
```

---

## 2. Phased Implementation Milestones (Execute Sequentially)

### Milestone 1: Project Scaffolding, Security Headers & Closed Auth
- Initialize Next.js (App Router, TypeScript, Tailwind CSS), install `framer-motion`, `lucide-react`, `recharts`, `zod`, `@supabase/ssr`, `@supabase/supabase-js`, `@google/genai`, `@noble/post-quantum`, `idb`, `web-push`.
- Configure `next.config.ts` with strict CSP, HSTS, and security headers from Doc `04`.
- Implement `src/lib/crypto/aes-gcm.ts` (AES-256-GCM with AAD) and `src/lib/crypto/pqc-envelope.ts` (ML-KEM-768 hybrid backup wrapper).
- Build `/login` with allowlist gate and Supabase Auth middleware.

### Milestone 2: Database Schema, Strict RLS & Baseline Seeding
- Apply SQL migrations from Doc `02` (`allowed_users` trigger, all domain tables, RLS policies, private `meal-photos` Storage bucket).
- Create idempotent onboarding seed function so User A can 1-click load their exact Excel baseline (21yo, 176 cm, 61.0 kg → 65.0 kg, 8 habits = 115 XP, Mon–Sun split, 6:45 AM–10:30 PM meal blocks, ₹3,246.50 food extras + ₹1,350 gym fee, Must/Useful/Later/Skip gear list) while User B gets a clean customizable onboarding wizard.
- **Explicit Check:** Confirm zero Gym Shortlist tables or routes exist.

### Milestone 3: Swiss Editorial UI System & Motivational Animations (Stitch Handoff)
- Integrate Stitch-generated layouts into `src/components/swiss/` and `src/components/motion/`.
- Implement Light (Archival Paper `#F5F3EE`) + Dark (Carbon Ink `#121210`) themes, `Space Grotesk` / `Inter` / `JetBrains Mono` fonts, and tactile button press shadows.
- Build motivational animations: `+XP` floaters, SVG completion ring, `S-Rank` rubber-stamp slam + geometric confetti, Full-Screen `Level-Up` editorial poster, mutable Web Audio micro-chimes, and mobile haptic feedback (`navigator.vibrate`).

### Milestone 4: Core Trackers, Biometrics & Customizable Units/Increments
- Implement `src/lib/units.ts` and `src/lib/scoring.ts` (100% unit-tested pure functions).
- Build **Today Check-In**, **Workout Lab** (with per-exercise customizable overload increment + rest timer + double-progression banner), **Body & 16-Week Milestones** (clock weight/height/age/measurements + BMR/TDEE + stall/fast-gain alerts), and **Budget & Gear Ledger**.

### Milestone 5: Extra Food Logger (Text + Photo Vision) & Macro Auto-Rollup
- Build client-side Canvas WebP compressor (`<= 150 KB`) and viewfinder scan animation.
- Implement `/api/food/estimate-text`, `/api/food/estimate-image`, and `/api/food/log` using `gemini-flash-lite-latest` (with `gemini-3.5-flash-lite` fallback) structured JSON output (`src/lib/gemini/food-vision.ts`).
- Wire automatic daily roll-up so extra food calories & protein immediately update `/fuel` gauges and auto-check Surplus/Protein habits on `/`.

### Milestone 6: Live Voice + Chat AI Performance Coach
- Implement `src/lib/gemini/tools.ts` with all read & write tools from Doc `03`, binding `user_id` strictly server-side.
- Build Dual Autonomy engine (`confirm_first` Action Cards + `autopilot` direct execution with `ai_action_audit_log` 1-click Undo).
- Wire browser Web Speech API (STT mic + live transcript + mutable TTS) into the global Coach Drawer.

### Milestone 7: PWA Offline Sync, Web Push Reminders & Free-Tier Launch
- Implement `public/sw.js`, `manifest.webmanifest`, and `src/lib/offline-queue.ts` (IndexedDB queue with automatic sync on `online` event).
- Deploy `dispatch-reminders` Supabase Edge Function + `pg_cron` (15-min interval + keep-alive).
- Run full verification suite and deploy to Vercel + Cloudflare Free Plan with PQC TLS verification.

---

## 3. Mandatory Definition of Done (Verification Gate)

Before marking the build complete, Antigravity must verify and pass every check below:

1. **Unit Tests (`vitest`):**
   - Habit XP sum, Day Rank thresholds (`>=90%` S-Rank, `>=75%` A-Rank, `>=50%` B-Rank), and Athlete Level transitions (`400 / 1000 / 2000 / 3500 XP`).
   - 16-Week stall rule (`3-week delta <= 0.1 kg`) and fast-gain rule (`> 0.5 kg/wk`).
   - Unit conversion round-trip accuracy (`kg <-> lb`, `cm <-> ft+in`, `ml <-> oz`) and per-exercise custom overload increment resolution.
2. **Security & Isolation Tests:**
   - Attempting signup with a non-allowlisted email fails at DB trigger.
   - Authenticated User A receives `0` rows when querying User B's check-ins, biometrics, extra food logs, or meal photo signed URLs.
   - AI Coach tool calls reject malformed Zod payloads and cannot access cross-user records.
   - Encrypted fields in Postgres are unreadable ciphertext (`v1:iv:tag:ct`) and decrypt cleanly via `APP_MASTER_KEY_256B`.
3. **E2E & PWA Audit (`playwright` + Lighthouse):**
   - Check off 8/8 habits → verify `+XP` animation, `S-Rank` stamp, and persistence across reload.
   - Upload extra food photo → verify WebP compression, macro breakdown card, and automatic daily calorie roll-up.
   - Run AI Coach budget shortfall prompt → verify Confirm-First Action Card applies budget swap AND `Undo` restores exact previous state.
   - Confirm PWA installability (`manifest.webmanifest`, `public/sw.js` `leanbulk-os-v7`) and verify production deployment (`leanbulk-os.vercel.app`).

---

## 4. Post-Release Updates & Latest Commit (`6c1a741`)

- **Weekday Workout Log Persistence & Rollover (`src/lib/workout-logs.ts`, `src/lib/offline-queue.ts`, `src/app/(dashboard)/workout/page.tsx`):** Replaced single-day drafts with multi-date local + IndexedDB + Supabase persistence keyed by `(date, exerciseId, setNumber)`, `keepalive: true` on set toggles, retired-exercise name joins in `/api/bootstrap`, and local calendar `+7d` rollover resetting checkboxes while retaining previous-week `Last X` hints.
- **Structural Workout Plan Validation & Progress Coaching (`src/lib/workout-plan-validator.ts`, `src/app/api/coach/chat/route.ts`, `src/lib/gemini/tools.ts`, `src/components/coach/CoachDrawer.tsx`):** Added intake/impossibility gating, weekly muscle volume (`10–16` sets over `2+` sessions, `<=10`/session), `5–8` non-duplicate exercises/day, targeted `patch_split` preservation, up to 4 server retries with diagnostic exercise mappings, mandatory Confirm-First approval diff + Undo, and data-grounded Progress Coaching.
- **Verified Post-Release Gate (`fix/qa-failures-and-motion`):** `tsc --noEmit` (`0` errors), `vitest run` (`8` files / `45` tests passing), `npm run build` (`28` routes), `playwright test` (`13/13` passing across `core-flows`, `motion-phase1`, `upgrades-8-items`, and `qa-fixes-and-motion`), plus live Chromium QA retest verification across all desktop (`1440px`) and mobile (`360/390/430px`) flows.
- **Prior Release (`6c1a741`):** Multi-date workout persistence, structural workout plan validation (`26/27` live Gemini matrix), and progress coaching verified.
