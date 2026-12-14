-- ============================================================
-- 012_eight_item_upgrades.sql
-- 1. Allow 'system' in user_preferences.theme_mode.
-- 2. Add rest timer alert toggles + available_equipment + reference_workout_split.
-- 3. Add optional body_fat_pct to athlete_biometrics_log.
-- 4. Add warmup_blocks & cooldown_blocks to workout_days, and quality to workout_exercises.
-- ============================================================

do $$
declare
  v_constraint text;
begin
  select c.conname
  into v_constraint
  from pg_constraint c
  where c.conrelid = 'public.user_preferences'::regclass
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) ilike '%theme_mode%';

  if v_constraint is not null then
    execute format('alter table public.user_preferences drop constraint %I', v_constraint);
  end if;
end $$;

alter table public.user_preferences
  add constraint user_preferences_theme_mode_check
  check (theme_mode in ('light', 'dark', 'system'));

alter table public.user_preferences
  add column if not exists rest_timer_sound_enabled boolean not null default true,
  add column if not exists rest_timer_vibrate_enabled boolean not null default true,
  add column if not exists rest_timer_notify_enabled boolean not null default true,
  add column if not exists available_equipment text[] not null default array['barbell','dumbbells','bench','cable','pullup_bar','kettlebell','plyo_box','jump_rope'],
  add column if not exists reference_workout_split text not null default '';

alter table public.athlete_biometrics_log
  add column if not exists body_fat_pct numeric(4,1) check (body_fat_pct is null or body_fat_pct between 3 and 70);

alter table public.workout_days
  add column if not exists warmup_blocks jsonb not null default '[]'::jsonb,
  add column if not exists cooldown_blocks jsonb not null default '[]'::jsonb;

alter table public.workout_exercises
  add column if not exists quality text not null default 'hypertrophy'
  check (quality in ('power', 'strength', 'hypertrophy', 'mobility'));
