# 02 — System Architecture, Database Schema & API Specification

> **Target Agent:** Google Antigravity (Backend, Database, API & Infrastructure Implementation)

---

## 1. High-Level System Architecture (100% Free-Tier Stack)

```mermaid
flowchart TB
  subgraph Client["Client PWA (Next.js App Router + Tailwind + Framer Motion)"]
    UI["Swiss Editorial UI & Animations"]
    Voice["Web Speech API (STT / TTS — 4 Free Presets)"]
    IDB["IndexedDB + Sync LocalStorage Store (7-Day Weekday Logs)"]
    SW["Service Worker v7 (PWA + Web Push, No Stale RSC)"]
    ImgComp["Client Canvas WebP Compressor (<=150 KB)"]
  end

  subgraph Edge["Cloudflare Free Plan (DNS Proxy + WAF)"]
    PQC["Hybrid Post-Quantum TLS 1.3 (X25519MLKEM768) + Rate Limit"]
  end

  subgraph AppServer["Vercel Hobby Free Tier (Next.js 15 Server)"]
    API["Route Handlers (Zod Validated + Plan Validator)"]
    Crypto["AES-256-GCM + Hybrid ML-KEM-768 Envelope Module"]
    CoachOrch["AI Coach Orchestrator (Tool Router + Validation Retry + Undo)"]
  end

  subgraph Data["Supabase Free Tier (Postgres + Auth + Storage + Cron)"]
    Auth["Supabase Auth (Closed 2-User Allowlist + Passkeys)"]
    PG["PostgreSQL 15+ (Migrations 001–012 + Strict RLS per auth.uid())"]
    Storage["Private Storage Bucket (Meal & Progress Photos, RLS Scoped)"]
    Cron["pg_cron + Edge Function (VAPID Web Push Dispatcher)"]
  end

  subgraph AI["Google AI Studio (Gemini API Free Tier)"]
    Gemini["gemini-flash-lite-latest + gemini-3.5-flash-lite Fallback"]
  end

  UI --> PQC
  ImgComp --> PQC
  Voice --> UI
  UI <--> IDB
  IDB --> PQC
  PQC --> API
  API --> Auth
  API --> Crypto --> PG
  API --> Storage
  API --> CoachOrch --> Gemini
  CoachOrch --> PG
  Cron --> SW
```

### 1.1 Architectural Principles
1. **Strict Server-Side Tenant Binding:** Every API route extracts `user.id` from the verified Supabase session cookie (`@supabase/ssr`). Neither the client nor the AI Coach LLM ever supplies a `user_id` parameter.
2. **Canonical Metric Storage + View-Layer Conversion:** All weights (`kg`), heights (`cm`), volumes (`ml`), and measurements (`cm`) are stored in canonical SI units in PostgreSQL. A shared `src/lib/units.ts` utility converts inputs/outputs cleanly to `lb`, `ft+in`, `oz`, or `in` based on `user_preferences`.
3. **Optimistic Offline-First & Weekday Cycle Persistence:** Habit toggles, hydration taps, and workout sets update React state, synchronous `localStorage` (`leanbulk_workout_logs_v2_<uid>`), and serialized IndexedDB immediately, then flush to Supabase via idempotent `client_mutation_id` upserts (`keepalive: true` on Done/Unlog toggles). Active weekday logs (`MON`–`SUN`) persist in local calendar time until that same weekday next week (`+7d` rollover), preserving historical `workout_sets` permanently across exercise swaps and plan updates (`is_active = false` retirement).
4. **Deterministic SSR Date Reconciliation:** Initial client state uses a constant SSR placeholder date in `AppDataProvider` and reconciles immediately on mount via `getLocalIsoDate()` so timezone or clock shifts never trigger React hydration mismatches.

---

## 2. PostgreSQL / Supabase Database Schema (With Strict RLS)

Enable RLS on **every** table. Every policy enforces `auth.uid() = user_id` (and `id = auth.uid()` on `profiles`).

```sql
-- ============================================================
-- 0. CLOSED 2-USER ALLOWLIST (NO PUBLIC SIGNUPS)
-- ============================================================
create table public.allowed_users (
  email text primary key,
  label text not null,
  created_at timestamptz not null default now()
);
-- Lock down completely: only service_role / postgres trigger reads this
alter table public.allowed_users enable row level security;

create or replace function public.enforce_email_allowlist()
returns trigger language plpgsql security definer as $$
begin
  if not exists (
    select 1 from public.allowed_users where lower(email) = lower(new.email)
  ) then
    raise exception 'Registration restricted to allowlisted athletes only.';
  end if;
  return new;
end;
$$;

create trigger trg_enforce_allowlist
before insert on auth.users
for each row execute function public.enforce_email_allowlist();

-- ============================================================
-- 1. PROFILES & USER PREFERENCES (UNITS, INCREMENTS, AI MODE)
-- ============================================================
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  timezone text not null default 'Asia/Kolkata',
  onboarding_completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  weight_unit text not null default 'kg' check (weight_unit in ('kg', 'lb')),
  height_unit text not null default 'cm' check (height_unit in ('cm', 'ft_in')),
  volume_unit text not null default 'ml' check (volume_unit in ('ml', 'oz')),
  measurement_unit text not null default 'cm' check (measurement_unit in ('cm', 'in')),
  currency_symbol text not null default '₹',
  currency_code text not null default 'INR',
  default_weight_increment_kg numeric(5,2) not null default 2.50 check (default_weight_increment_kg > 0),
  theme_mode text not null default 'light' check (theme_mode in ('light', 'dark')),
  sound_enabled boolean not null default true,
  haptics_enabled boolean not null default true,
  reduced_motion boolean not null default false,
  ai_autonomy_mode text not null default 'confirm_first' check (ai_autonomy_mode in ('confirm_first', 'autopilot')),
  ai_voice_tts_enabled boolean not null default true,
  encrypted_byok_gemini_key text, -- AES-256-GCM envelope encrypted if user supplies custom key
  updated_at timestamptz not null default now()
);

-- ============================================================
-- 2. ATHLETE BIOMETRICS & BODY STATS HISTORY ("CLOCK MY STATS")
-- ============================================================
create table public.athlete_biometrics_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  recorded_at timestamptz not null default now(),
  age_years smallint check (age_years between 13 and 100),
  sex text check (sex in ('male', 'female', 'unspecified')),
  height_cm numeric(5,2) check (height_cm between 100 and 250),
  weight_kg numeric(5,2) not null check (weight_kg between 25 and 300),
  body_type text default 'ectomorph',
  goal_phase text not null default 'lean_bulk' check (goal_phase in ('lean_bulk', 'cut', 'maintenance', 'recomp')),
  activity_level text not null default 'moderately_active',
  target_weight_kg numeric(5,2),
  weekly_rate_kg numeric(4,2) not null default 0.25,
  daily_calorie_target int not null default 2850,
  daily_protein_target_g int not null default 125,
  -- Optional body measurements (stored canonically in cm)
  waist_cm numeric(5,2),
  chest_cm numeric(5,2),
  arms_cm numeric(5,2),
  shoulders_cm numeric(5,2),
  thighs_cm numeric(5,2),
  encrypted_notes text, -- AES-256-GCM encrypted sensitive notes
  created_at timestamptz not null default now()
);
create index idx_biometrics_user_date on public.athlete_biometrics_log(user_id, recorded_at desc);

-- ============================================================
-- 3. HABITS, DAILY CHECK-INS & XP ENGINE
-- ============================================================
create table public.habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slug text not null,
  title text not null,
  xp_value int not null check (xp_value between 1 and 100),
  habit_type text not null default 'boolean' check (habit_type in ('boolean', 'calorie_auto', 'protein_auto', 'hydration', 'workout_auto')),
  target_numeric numeric(8,2),
  sort_order smallint not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index idx_habits_user_slug on public.habits(user_id, slug);

create table public.daily_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  checkin_date date not null,
  planned_session text,
  hydration_ml int not null default 0,
  energy_rating smallint check (energy_rating between 1 and 5),
  encrypted_daily_note text,
  total_xp int not null default 0,
  completion_pct numeric(5,2) not null default 0,
  day_rank text check (day_rank in ('S-Rank', 'A-Rank', 'B-Rank', 'Reset')),
  updated_at timestamptz not null default now(),
  unique(user_id, checkin_date)
);

create table public.habit_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  checkin_date date not null,
  habit_id uuid not null references public.habits(id) on delete cascade,
  status text not null check (status in ('done', 'missed', 'pending')),
  xp_awarded int not null default 0,
  client_mutation_id uuid,
  updated_at timestamptz not null default now(),
  unique(user_id, checkin_date, habit_id)
);

-- ============================================================
-- 4. WORKOUT SPLIT, CUSTOMIZABLE INCREMENTS & SET LOGS
-- ============================================================
create table public.workout_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 0 and 6), -- 0=Sun..6=Sat
  session_name text not null,
  session_type text not null check (session_type in ('lifting', 'athletic', 'active_rest', 'full_rest')),
  notes text,
  unique(user_id, day_of_week)
);

create table public.workout_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workout_day_id uuid not null references public.workout_days(id) on delete cascade,
  name text not null,
  target_sets smallint not null default 3,
  rep_min smallint not null default 8,
  rep_max smallint not null default 12,
  rep_unit text not null default 'reps', -- 'reps', 'reps/leg', 'sec', 'm'
  custom_increment_kg numeric(5,2), -- NULL falls back to user_preferences.default_weight_increment_kg
  current_working_weight_kg numeric(6,2) not null default 0,
  rest_seconds smallint not null default 90,
  form_cue text,
  sort_order smallint not null default 0,
  is_active boolean not null default true
);

create table public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_date date not null,
  workout_day_id uuid references public.workout_days(id) on delete set null,
  duration_minutes smallint,
  overload_achieved boolean not null default false,
  notes text,
  completed_at timestamptz default now()
);

create table public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references public.workout_sessions(id) on delete cascade,
  exercise_id uuid not null references public.workout_exercises(id) on delete cascade,
  set_number smallint not null,
  weight_kg numeric(6,2) not null default 0,
  reps_completed numeric(6,2) not null default 0,
  rpe numeric(3,1),
  is_pr boolean not null default false,
  client_mutation_id uuid,
  created_at timestamptz not null default now()
);

-- ============================================================
-- 5. 16-WEEK MILESTONES
-- ============================================================
create table public.weekly_milestones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  week_number smallint not null check (week_number >= 0),
  weigh_in_date date,
  morning_weight_kg numeric(5,2),
  target_weight_kg numeric(5,2) not null,
  weekly_change_kg numeric(4,2),
  status text not null default 'Pending' check (status in ('Baseline', 'Pending', 'On Track', 'Too fast: trim slightly', 'Stalled 3 wks: add ~300 kcal', 'Goal Achieved')),
  hit_overload boolean not null default false,
  budget_adhered boolean not null default false,
  top_pr_note text,
  unique(user_id, week_number)
);

-- ============================================================
-- 6. MEAL SCHEDULE + AD-HOC EXTRA FOOD (TEXT & VISION LOGS)
-- ============================================================
create table public.meal_schedule_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  block_time time not null,
  title text not null,
  description text not null,
  estimated_kcal int not null default 0,
  estimated_protein_g numeric(5,1) not null default 0,
  source_tag text,
  sort_order smallint not null default 0,
  is_active boolean not null default true
);

create table public.meal_block_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null,
  block_id uuid not null references public.meal_schedule_blocks(id) on delete cascade,
  completed boolean not null default true,
  unique(user_id, log_date, block_id)
);

create table public.extra_food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null,
  logged_at timestamptz not null default now(),
  input_mode text not null check (input_mode in ('text', 'image', 'voice', 'manual')),
  raw_query text,
  storage_image_path text, -- private bucket path: <user_id>/<uuid>.webp
  items_json jsonb not null default '[]'::jsonb, -- [{name, quantity, kcal, protein_g, carbs_g, fat_g}]
  total_kcal int not null check (total_kcal >= 0),
  total_protein_g numeric(6,1) not null default 0,
  total_carbs_g numeric(6,1) not null default 0,
  total_fat_g numeric(6,1) not null default 0,
  ai_confidence text check (ai_confidence in ('high', 'medium', 'low', 'manual')),
  created_at timestamptz not null default now()
);
create index idx_extra_food_user_date on public.extra_food_logs(user_id, log_date desc);

-- ============================================================
-- 7. MONTHLY BUDGET & GEAR CHECKLIST (NO GYM SHORTLIST)
-- ============================================================
create table public.budget_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  target_monthly_budget numeric(10,2) not null default 4500,
  hard_max_budget numeric(10,2) not null default 5000,
  gym_monthly_fee numeric(10,2) not null default 1350,
  gym_fee_cap numeric(10,2) not null default 1500,
  updated_at timestamptz not null default now()
);

create table public.budget_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  unit text not null,
  qty_per_month numeric(8,2) not null,
  unit_price numeric(8,2) not null,
  notes text,
  is_active boolean not null default true,
  sort_order smallint not null default 0
);

create table public.gear_checklist_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  priority text not null check (priority in ('Must', 'Useful', 'Later', 'Skip')),
  name text not null,
  rationale text,
  est_low numeric(8,2) not null default 0,
  est_high numeric(8,2) not null default 0,
  already_have boolean not null default false,
  sort_order smallint not null default 0
);

-- ============================================================
-- 8. WEB PUSH NOTIFICATIONS & AI COACH AUDIT LOG
-- ============================================================
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

create table public.notification_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('meal', 'hydration', 'workout', 'sleep', 'weigh_in')),
  label text not null,
  trigger_time time not null,
  days_mask smallint[] not null default '{0,1,2,3,4,5,6}',
  enabled boolean not null default true
);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  proposed_actions jsonb, -- structured Confirm-First cards
  created_at timestamptz not null default now()
);

create table public.ai_action_audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tool_name text not null,
  execution_mode text not null check (execution_mode in ('confirm_first', 'autopilot')),
  summary text not null,
  payload_args jsonb not null,
  before_snapshot jsonb not null, -- enables 1-click Undo rollback
  after_snapshot jsonb not null,
  reverted_at timestamptz,
  created_at timestamptz not null default now()
);
```

### 2.1 Row-Level Security (RLS) Template (Apply to Every Table)

```sql
-- Example applied uniformly to every table with user_id:
alter table public.extra_food_logs enable row level security;

create policy "Users manage own extra_food_logs"
on public.extra_food_logs
for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);
```

And for the private `meal-photos` Supabase Storage bucket:
```sql
create policy "Users access only own folder in meal-photos"
on storage.objects for all
using (bucket_id = 'meal-photos' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'meal-photos' and (storage.foldername(name))[1] = auth.uid()::text);
```

---

## 3. Core API & Server Action Contracts

All endpoints validate payloads with **Zod**, enforce authenticated session via `@supabase/ssr`, and return standardized `{ ok: boolean, data?: T, error?: string }`.

| Endpoint / Action | Method | Purpose & Key Logic |
| :--- | :--- | :--- |
| `/api/bootstrap` | `GET` | Hydrates full user-scoped snapshot (`preferences`, `biometrics`, `habits`, `workoutDays`, `workoutExercises`, `mealBlocks` sorted by `block_time` ascending, `recentWorkoutSets`, `progressSnapshots`, `budget`, `gear`, `aiMessages`, `aiAuditLog`) with `inflightSeedByUser` idempotent seed locking. Returns `401` if unauthenticated when Supabase is configured. |
| `/api/checkin/toggle` | `POST` | Idempotent habit toggle (`client_mutation_id`). Recomputes `total_xp`, `completion_pct`, `day_rank`, and returns `{ leveledUp, newRank, sRankUnlocked }` for UI celebrations. |
| `/api/workouts/log-set` | `POST` | Supports `log_set` (idempotent `client_mutation_id` upsert by `(user_id, session_id, exercise_id, set_number)`), `unlog_set`, `update_exercise`, `swap_exercise`, `apply_deload`, and `finish_session`. Checks double-progression rep ceilings using `custom_increment_kg ?? default_weight_increment_kg`. |
| `/api/biometrics` | `GET / POST` | Reads latest & historical stats or clocks new weight/height/age/measurements/`body_fat_pct`. Computes Mifflin-St Jeor BMR/TDEE and syncs active targets. |
| `/api/plan/regenerate` | `POST` | Deterministic safety-clamped calorie/macro & training plan recalculation on biometric, equipment, or budget shifts. |
| `/api/food/estimate-text` | `POST` | Accepts `{ query, logDate }`. Calls Gemini (`gemini-flash-lite-latest` / `gemini-3.5-flash-lite`) structured JSON mode to return itemized macros + confidence; requires authenticated session (`401` otherwise). |
| `/api/food/estimate-image` | `POST` | Accepts `multipart/form-data` (compressed WebP) + optional portion hint. Uploads to private `meal-photos` bucket, runs Gemini Vision, returns itemized macros + `storage_image_path`. |
| `/api/food/log` | `POST / PATCH / DELETE` | Supports idempotent UUID `upsert` (`extra_food_logs`) and `action: 'add_meal_block'` (`meal_schedule_blocks`) for lossless Delete+Undo & custom meal block persistence, plus macro recalculation. |
| `/api/coach/chat` | `POST` | Streaming NDJSON + fallback AI Coach turn with live snapshot injection, intake/impossibility gate, `workout-plan-validator.ts` validation + up to 4 server retries, deterministic budget-swap tool enforcement, Confirm-First diff proposals, and Autopilot execution. |
| `/api/coach/equipment-plan` | `POST` | Analyzes uploaded gym equipment photos via Gemini Vision (`src/lib/gemini/equipment-vision.ts`) to propose an equipment-aligned workout split. |
| `/api/coach/tts` | `POST` | Optional server TTS synthesis helper matching the active voice preset. |
| `/api/coach/actions/[id]/confirm` | `POST` | Validates and executes a Confirm-First proposed tool call (returning HTTP `400` if workout plan validation fails) and writes pre/post snapshot to `ai_action_audit_log`. |
| `/api/coach/actions/[id]/undo` | `POST` | Atomically restores `before_snapshot` from `ai_action_audit_log` (including `workout_days`, `workout_exercises` `quality`/`rest_seconds`/`is_active`/`sort_order`, budget, biometrics, targets) and sets `reverted_at = now()`. |
| `/api/ledger` | `POST` | Saves budget settings, food extra line items, and gear checklist toggles. |
| `/api/settings` | `POST / PATCH` | Persists units, theme (`light`/`dark`/`system`), voice presets, equipment/split preferences, encrypted BYOK Gemini key, and `tour_completed`. |
| `/api/backup/export` | `GET` | Exports full user-scoped snapshot JSON for client-side `@noble/post-quantum` ML-KEM-768 `.lbos.enc` backup wrapping. |
| `/api/push/subscribe`, `/api/push/test`, `/api/push/action` | `POST / DELETE` | Manages VAPID subscriptions, test pushes, and notification quick-action callbacks (`+500ml Water`, `Mark Done`, `Snooze`). |
| `supabase/functions/dispatch-reminders` | Cron (every 15m) | Checks `notification_schedules` matching current user timezone window and sends encrypted Web Push notifications via `web-push`. |

---

## 4. Applied Database Migrations Summary (`supabase/migrations/001`–`013`)

- `001_initial_schema.sql`, `002_rls_policies.sql`, `003_storage_and_cron.sql`: Core tables, `allowed_users` trigger, owner RLS, `meal-photos` private bucket, and `pg_cron` reminder/keep-alive schedule.
- `004_allow_zero_unset_biometrics.sql`: Allows clean zero-initialized starting stats for new profiles (`weight_kg = 0`, `height_cm = 0`, `age_years = 0`).
- `005_grant_authenticated_table_privileges.sql`: Explicit `authenticated` role table grants paired with RLS.
- `006_add_tour_completed.sql`: Adds `profiles.tour_completed` for the skip/replayable interactive App Tour.
- `007_performance_indexes_and_storage_cleanup.sql`: Composite query indexes and storage maintenance helpers.
- `008_push_delivery_and_voice_prefs.sql`, `010_four_voices_and_clean_hydration.sql`, `011_final_four_free_voices.sql`: Push delivery metadata, deduplicated hydration reminder pacing, and final 4 free voice presets (`us_male`, `british_male`, `friday_female`, `calm_female`).
- `009_pro_suite_features.sql`: Adds `coach_memory`, `smart_adaptive_reminders`, `partner_nudge_enabled`, `progress_snapshots`, and `partner_nudges` + `get_partner_pulse()` / `send_partner_nudge()` RPCs.
- `012_eight_item_upgrades.sql`: Adds `theme_mode` `'system'` option, rest-timer sound/vibration/notification toggles, `available_equipment`, `reference_workout_split`, `body_fat_pct`, `workout_days.warmup_blocks`/`cooldown_blocks`, and `workout_exercises.quality`.
- `013_remove_partner_pulse.sql`: Drops the retired `partner_nudges` table, `get_partner_pulse()` / `send_partner_nudge()` RPCs, and `user_preferences.partner_nudge_enabled`.
