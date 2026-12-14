-- ============================================================
-- 008_push_delivery_and_voice_prefs.sql
-- 1. Adds AI Coach voice preset, playback rate, and HD voice
--    preferences to user_preferences.
-- 2. Adds push_delivery_log table with strict RLS & grants so
--    each scheduled reminder fires reliably once per local day.
-- ============================================================

alter table public.user_preferences
  add column if not exists ai_voice_preset text not null default 'direct_coach',
  add column if not exists ai_voice_rate numeric(3,2) not null default 1.08,
  add column if not exists ai_hd_voice_enabled boolean not null default false;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'user_preferences_ai_voice_preset_check'
      and conrelid = 'public.user_preferences'::regclass
  ) then
    alter table public.user_preferences
      add constraint user_preferences_ai_voice_preset_check
      check (ai_voice_preset in ('direct_coach', 'british_pro', 'indian_english', 'calm_female', 'auto'));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'user_preferences_ai_voice_rate_check'
      and conrelid = 'public.user_preferences'::regclass
  ) then
    alter table public.user_preferences
      add constraint user_preferences_ai_voice_rate_check
      check (ai_voice_rate >= 0.50 and ai_voice_rate <= 2.00);
  end if;
end $$;

create table if not exists public.push_delivery_log (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.notification_schedules(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  sent_date date not null,
  sent_at timestamptz not null default now(),
  unique(schedule_id, sent_date)
);

create index if not exists idx_push_delivery_log_user_date
  on public.push_delivery_log(user_id, sent_date desc);

alter table public.push_delivery_log enable row level security;
alter table public.push_delivery_log force row level security;

drop policy if exists "Users manage own push_delivery_log" on public.push_delivery_log;
create policy "Users manage own push_delivery_log"
on public.push_delivery_log for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.push_delivery_log to authenticated;
grant select on table public.profiles to service_role;
grant select on table public.notification_schedules to service_role;
grant select, delete on table public.push_subscriptions to service_role;
grant select, insert, delete on table public.push_delivery_log to service_role;
