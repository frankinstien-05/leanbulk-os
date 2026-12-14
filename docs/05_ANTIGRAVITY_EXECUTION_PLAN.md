# 05 — Antigravity SDLC Execution Plan & Build Playbook

> **Target Agent:** Google Antigravity (Autonomous Full-Stack Engineering & Verification)  
> **Inputs:** `00_STITCH_FRONTEND_SPEC.md` (plus exported Stitch UI components), `01_PRD.md`, `02_SYSTEM_ARCHITECTURE_AND_DB_SCHEMA.md`, `03_AI_COACH_AND_VISION_SPEC.md`, `04_SECURITY_PQC_AND_FREE_TIER_DEPLOYMENT.md`

---

## 1. Recommended Repository Structure

```text
leanbulk-os/
├── docs/                          # Place all 6 .md specs here as source of truth
├── public/
│   ├── manifest.webmanifest       # PWA install metadata (Swiss Editorial icons)
│   └── sw.js                      # Service Worker (offline cache + Web Push handler)
├── supabase/
│   ├── migrations/
│   │   ├── 001_initial_schema.sql
│   │   ├── 002_rls_policies.sql
│   │   └── 003_storage_and_cron.sql
│   ├── seed.sql                   # Seeds User A baseline (61kg, 8 habits, Mon-Sun split, budget, gear)
│   └── functions/
│       └── dispatch-reminders/    # Deno Edge Function for VAPID Web Push
├── src/
│   ├── app/
│   │   ├── (auth)/login/          # Allowlisted login + Passkey support
│   │   ├── (dashboard)/
│   │   │   ├── page.tsx           # Today: Athlete Command Center & Daily Check-In
│   │   │   ├── workout/page.tsx   # Workout Lab & Customizable Double Progression
│   │   │   ├── fuel/page.tsx      # Office Meal Timeline + Extra Food Text/Photo Logger
│   │   │   ├── body/page.tsx      # Clock Current Stats (Biometrics) + 16-Wk Milestones
│   │   │   ├── ledger/page.tsx    # Monthly Budget + Gear Checklist (NO Gym Shortlist)
│   │   │   └── settings/page.tsx  # Units, Increments, Habits, Notifications, AI Mode, PQC Export
│   │   └── api/
│   │       ├── checkin/toggle/route.ts
│   │       ├── workouts/log-set/route.ts
│   │       ├── biometrics/route.ts
│   │       ├── food/estimate-text/route.ts
│   │       ├── food/estimate-image/route.ts
│   │       ├── food/log/route.ts
│   │       ├── coach/chat/route.ts
│   │       ├── coach/actions/[id]/confirm/route.ts
│   │       ├── coach/actions/[id]/undo/route.ts
│   │       └── push/subscribe/route.ts
│   ├── components/
│   │   ├── swiss/                 # Core Swiss Editorial primitives (Card, Stamp, TactileButton, Ring)
│   │   ├── motion/                # Framer Motion celebrations (XpFloat, SRankStamp, LevelUpPoster)
│   │   ├── coach/                 # Global Voice/Chat Drawer, ActionCard, Waveform
│   │   └── food/                  # ExtraFoodModal (Text + Camera/WebP Compressor + Scan Overlay)
│   └── lib/
│       ├── supabase/              # server.ts, client.ts, middleware.ts
│       ├── crypto/                # aes-gcm.ts + pqc-envelope.ts (@noble/post-quantum ML-KEM-768)
│       ├── units.ts               # Canonical SI <-> kg/lb, cm/ft-in, ml/oz, currency formatter
│       ├── scoring.ts             # Pure deterministic XP, Day Rank, Level, Stall & Overload math
│       ├── offline-queue.ts       # IndexedDB mutation queue + background sync
│       └── gemini/                # client.ts, tools.ts, system-prompt.ts, food-vision.ts
├── tests/
│   ├── unit/scoring.test.ts       # Vitest tests for XP, Rank, Units, Stall, Custom Increment
│   ├── security/rls.test.ts       # Cross-user isolation verification (User A vs User B)
│   └── e2e/core-flows.spec.ts     # Playwright E2E (Check-in, S-Rank, Extra Food, Coach Undo)
├── next.config.ts                 # Strict CSP, HSTS, security headers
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
- Implement `/api/food/estimate-text`, `/api/food/estimate-image`, and `/api/food/log` using `gemini-2.5-flash` structured JSON output.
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
   - Confirm Lighthouse PWA installability, Performance `>= 90`, Accessibility `>= 95`.
