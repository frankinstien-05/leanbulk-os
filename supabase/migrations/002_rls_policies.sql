-- ============================================================
-- 002_rls_policies.sql — Strict Tenant Isolation (auth.uid())
-- Every table enables & forces RLS. Zero cross-user visibility.
-- ============================================================

-- Lock down allowed_users completely (only SECURITY DEFINER trigger / service_role)
alter table public.allowed_users enable row level security;
alter table public.allowed_users force row level security;

-- Profiles (id = auth.uid())
alter table public.profiles enable row level security;
alter table public.profiles force row level security;
drop policy if exists "Users manage own profile" on public.profiles;
create policy "Users manage own profile"
on public.profiles for all
using (auth.uid() = id)
with check (auth.uid() = id);

-- Helper DO block to enforce uniform strict user_id RLS on every domain table
do $$
declare
  tbl text;
  user_tables text[] := array[
    'user_preferences',
    'athlete_biometrics_log',
    'habits',
    'daily_checkins',
    'habit_completions',
    'workout_days',
    'workout_exercises',
    'workout_sessions',
    'workout_sets',
    'weekly_milestones',
    'meal_schedule_blocks',
    'meal_block_completions',
    'extra_food_logs',
    'budget_settings',
    'budget_items',
    'gear_checklist_items',
    'push_subscriptions',
    'notification_schedules',
    'ai_messages',
    'ai_action_audit_log',
    'ai_rate_limits'
  ];
begin
  foreach tbl in array user_tables loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('alter table public.%I force row level security;', tbl);
    execute format('drop policy if exists "Users manage own %I" on public.%I;', tbl, tbl);
    execute format(
      'create policy "Users manage own %I" on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id);',
      tbl, tbl
    );
  end loop;
end $$;
