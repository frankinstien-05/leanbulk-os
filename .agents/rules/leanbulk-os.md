---
trigger: always_on
description: Core LeanBulk OS architecture, security, unit, command, and file-map rules.
---

# LeanBulk OS Workspace Rule

## Product
- Private installable PWA for 2 allowlisted users (`allowed_users`) with fully isolated data. No public signup, social features, billing, paid APIs, or gym directory.

## Stack
- Next.js 15 App Router, TypeScript, Supabase (Auth, Postgres, Storage, Edge Functions), and Gemini (`gemini-flash-lite-latest` / `gemini-3.5-flash-lite`). Free tiers only.

## Security
- Forced RLS (`auth.uid() = user_id`) on every user table and private storage path.
- Gemini calls, AES-256-GCM keys, service-role clients, and VAPID secrets remain server-side.
- All `/api/*` endpoints return `401` without an authenticated session whenever Supabase is configured; AI routes enforce `30` calls/hour per user (including chat, vision, food estimation, and TTS).

## Data
- Store weights (`kg`), heights/measurements (`cm`), and fluids (`ml`) in metric units; convert only at display via `src/lib/units.ts`.
- Default and per-exercise weight overload increments are user-configurable (`default_weight_increment_kg`, `custom_increment_kg`).

## Commands
- `npm run typecheck` (`tsc --noEmit`), `npm test` (`vitest run`), `npm run test:e2e` (`playwright test`), `npm run build` (`next build`).

## Key Map (`src/lib`)
- `src/lib/scoring.ts`: XP, Day Ranks, Athlete Tiers, double progression, stall/fast-gain rules.
- `src/lib/units.ts`: Metric SI storage conversions and weight increment resolution.
- `src/lib/workout-logs.ts`: 7-day weekday log resolution, +7d rollover hints, progression summary.
- `src/lib/workout-plan-validator.ts`: Split rules, muscle volume caps, dedup, safe partial edits.
- `src/lib/training-engine.ts`: Quality ordering (`power`/`strength`/`hypertrophy`) and warmup/cooldown blocks.
- `src/lib/plan-regeneration.ts`: Safety-clamped nutrition, macro, budget, and split recalculation.
- `src/lib/intelligence.ts`: Fatigue/deload checks, plate calculator, rest suggestions, swaps.
- `src/lib/offline-queue.ts`: IndexedDB offline queue and multi-date workout storage.
- `src/lib/motion-tokens.ts`: Shared Swiss spring/duration/route-order Framer Motion tokens.
- `src/lib/store/AppDataProvider.tsx`: Client state hydration, Delete+Undo, validation notices, optimistic sync.
- `src/lib/crypto/aes-gcm.ts` & `pqc-envelope.ts`: Server AES-256-GCM fields and ML-KEM-768 backup wrapping.
- `src/lib/gemini/*`: Model client/rate-limit, system prompt, tools, food/equipment vision, voice presets.
- `src/lib/supabase/*`: SSR/browser clients and auth session middleware.
- `src/lib/seed/*`: Default preview snapshot and allowlisted baseline seed.

## Key Map (`src/app/api`)
- `bootstrap/route.ts`: Full authenticated workspace hydration and session baseline seeding.
- `checkin/toggle/route.ts`: Idempotent habit toggles, XP/Rank calculation, hydration updates.
- `workouts/log-set/route.ts`: Set log/unlog, exercise config, swaps, deload, session finish.
- `biometrics/route.ts` & `plan/regenerate/route.ts`: Body stats, progress photos, plan recalculation.
- `food/estimate-text/route.ts`, `estimate-image/route.ts`, `log/route.ts`: Macro estimation & intake logs.
- `coach/chat/route.ts`, `equipment-plan/route.ts`, `tts/route.ts`: Gemini coach stream, photo plans, TTS.
- `coach/actions/[id]/confirm/route.ts` & `undo/route.ts`: Confirm-First execution and snapshot rollback.
- `ledger/route.ts`, `settings/route.ts`, `backup/export/route.ts`: Budget/gear, preferences, encrypted export.
- `push/subscribe/route.ts`, `test/route.ts`, `action/route.ts`: Web Push registration and notification actions.
