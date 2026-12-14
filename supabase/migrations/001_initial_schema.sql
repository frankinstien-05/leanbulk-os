-- ============================================================
-- 001_initial_schema.sql — LeanBulk OS
-- Strictly excludes any gym shortlist / gym directory tables.
-- ============================================================

create extension if not exists pgcrypto;

-- 0. CLOSED 2-USER ALLOWLIST (NO PUBLIC SIGNUPS)
create table if not exists public.allowed_users (
  email text primary key,
  label text not null,
  created_at timestamptz not null default now()
);

create or replace function public.enforce_email_allowlist()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.allowed_users where lower(email) = lower(new.email)
  ) then
    raise exception 'Registration restricted to allowlisted athletes only.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_allowlist on auth.users;
create trigger trg_enforce_allowlist
before insert on auth.users
for each row execute function public.enforce_email_allowlist();

-- 1. PROFILES & USER PREFERENCES
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  timezone text not null default 'Asia/Kolkata',
  onboarding_completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_preferences (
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
  encrypted_byok_gemini_key text,
  updated_at timestamptz not null default now()
);

-- 2. ATHLETE BIOMETRICS & BODY STATS HISTORY ("CLOCK CURRENT STATS")
create table if not exists public.athlete_biometrics_log (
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
  waist_cm numeric(5,2),
  chest_cm numeric(5,2),
  arms_cm numeric(5,2),
  shoulders_cm numeric(5,2),
  thighs_cm numeric(5,2),
  encrypted_notes text,
  created_at timestamptz not null default now()
);
create index if not exists idx_biometrics_user_date on public.athlete_biometrics_log(user_id, recorded_at desc);

-- 3. HABITS, DAILY CHECK-INS & XP ENGINE
create table if not exists public.habits (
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
create unique index if not exists idx_habits_user_slug on public.habits(user_id, slug);

create table if not exists public.daily_checkins (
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

create table if not exists public.habit_completions (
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

-- 4. WORKOUT SPLIT, CUSTOMIZABLE INCREMENTS & SET LOGS
create table if not exists public.workout_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  session_name text not null,
  session_type text not null check (session_type in ('lifting', 'athletic', 'active_rest', 'full_rest')),
  notes text,
  unique(user_id, day_of_week)
);

create table if not exists public.workout_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workout_day_id uuid not null references public.workout_days(id) on delete cascade,
  name text not null,
  target_sets smallint not null default 3,
  rep_min smallint not null default 8,
  rep_max smallint not null default 12,
  rep_unit text not null default 'reps',
  custom_increment_kg numeric(5,2),
  current_working_weight_kg numeric(6,2) not null default 0,
  rest_seconds smallint not null default 90,
  form_cue text,
  sort_order smallint not null default 0,
  is_active boolean not null default true
);

create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_date date not null,
  workout_day_id uuid references public.workout_days(id) on delete set null,
  duration_minutes smallint,
  overload_achieved boolean not null default false,
  notes text,
  completed_at timestamptz default now()
);

create table if not exists public.workout_sets (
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

-- 5. 16-WEEK MILESTONES
create table if not exists public.weekly_milestones (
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

-- 6. MEAL SCHEDULE + AD-HOC EXTRA FOOD (TEXT & VISION LOGS)
create table if not exists public.meal_schedule_blocks (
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

create table if not exists public.meal_block_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null,
  block_id uuid not null references public.meal_schedule_blocks(id) on delete cascade,
  completed boolean not null default true,
  unique(user_id, log_date, block_id)
);

create table if not exists public.extra_food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null,
  logged_at timestamptz not null default now(),
  input_mode text not null check (input_mode in ('text', 'image', 'voice', 'manual')),
  raw_query text,
  storage_image_path text,
  items_json jsonb not null default '[]'::jsonb,
  total_kcal int not null check (total_kcal >= 0),
  total_protein_g numeric(6,1) not null default 0,
  total_carbs_g numeric(6,1) not null default 0,
  total_fat_g numeric(6,1) not null default 0,
  ai_confidence text check (ai_confidence in ('high', 'medium', 'low', 'manual')),
  created_at timestamptz not null default now()
);
create index if not exists idx_extra_food_user_date on public.extra_food_logs(user_id, log_date desc);

-- 7. MONTHLY BUDGET & GEAR CHECKLIST (NO GYM SHORTLIST)
create table if not exists public.budget_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  target_monthly_budget numeric(10,2) not null default 4500,
  hard_max_budget numeric(10,2) not null default 5000,
  gym_monthly_fee numeric(10,2) not null default 1350,
  gym_fee_cap numeric(10,2) not null default 1500,
  updated_at timestamptz not null default now()
);

create table if not exists public.budget_items (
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

create table if not exists public.gear_checklist_items (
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

-- 8. WEB PUSH NOTIFICATIONS, RATE LIMITS & AI COACH AUDIT LOG
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

create table if not exists public.notification_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('meal', 'hydration', 'workout', 'sleep', 'weigh_in')),
  label text not null,
  trigger_time time not null,
  days_mask smallint[] not null default '{0,1,2,3,4,5,6}',
  enabled boolean not null default true
);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  proposed_actions jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.ai_action_audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tool_name text not null,
  execution_mode text not null check (execution_mode in ('confirm_first', 'autopilot')),
  summary text not null,
  payload_args jsonb not null,
  before_snapshot jsonb not null,
  after_snapshot jsonb not null,
  reverted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.ai_rate_limits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  window_start timestamptz not null default date_trunc('hour', now()),
  call_count int not null default 0,
  unique(user_id, window_start)
);
