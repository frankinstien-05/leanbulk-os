-- ============================================================
-- 009_pro_suite_features.sql
-- 1. Adds coach_memory, smart_adaptive_reminders, and
--    partner_nudge_enabled to public.user_preferences.
-- 2. Creates public.progress_snapshots with forced owner RLS.
-- 3. Creates public.partner_nudges with strict sender/recipient RLS.
-- 4. Creates SECURITY DEFINER RPCs get_partner_pulse() and
--    send_partner_nudge(p_message text) restricted to allowlisted
--    users and exposing ONLY display_name, latest day_rank,
--    streak_days, partner_nudge_enabled, and recent nudges.
-- ============================================================

alter table public.user_preferences
  add column if not exists coach_memory text not null default '',
  add column if not exists smart_adaptive_reminders boolean not null default true,
  add column if not exists partner_nudge_enabled boolean not null default false;

-- ------------------------------------------------------------
-- Private Progress Snapshots (stored in meal-photos/{uid}/progress/)
-- ------------------------------------------------------------
create table if not exists public.progress_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  snapshot_date date not null,
  storage_path text not null,
  note text default '',
  weight_kg numeric(5,2),
  created_at timestamptz not null default now()
);

create index if not exists idx_progress_snapshots_user_date
  on public.progress_snapshots(user_id, snapshot_date desc, created_at desc);

alter table public.progress_snapshots enable row level security;
alter table public.progress_snapshots force row level security;

drop policy if exists "Users manage own progress_snapshots" on public.progress_snapshots;
create policy "Users manage own progress_snapshots"
on public.progress_snapshots for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.progress_snapshots to authenticated;

-- ------------------------------------------------------------
-- Closed 2-User Partner Nudges (strictly <= 140 chars)
-- ------------------------------------------------------------
create table if not exists public.partner_nudges (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid references auth.users(id) on delete cascade not null,
  recipient_id uuid references auth.users(id) on delete cascade not null,
  message text not null check (char_length(message) between 1 and 140),
  created_at timestamptz not null default now()
);

create index if not exists idx_partner_nudges_pair_created
  on public.partner_nudges(recipient_id, sender_id, created_at desc);

alter table public.partner_nudges enable row level security;
alter table public.partner_nudges force row level security;

drop policy if exists "Users read own partner_nudges" on public.partner_nudges;
create policy "Users read own partner_nudges"
on public.partner_nudges for select
using (auth.uid() = sender_id or auth.uid() = recipient_id);

drop policy if exists "Users insert own partner_nudges" on public.partner_nudges;
create policy "Users insert own partner_nudges"
on public.partner_nudges for insert
with check (auth.uid() = sender_id);

grant select, insert on table public.partner_nudges to authenticated;

-- ------------------------------------------------------------
-- Privacy-Minimized Partner Pulse RPCs (SECURITY DEFINER)
-- Never exposes biometrics, weights, calories, notes, or budget.
-- ------------------------------------------------------------
create or replace function public.get_partner_pulse()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_partner_id uuid;
  v_self_enabled boolean := false;
  v_partner_enabled boolean := false;
  v_partner_name text := null;
  v_latest_rank text := null;
  v_streak_days int := 0;
  v_nudges jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  if not exists (
    select 1
    from auth.users u
    join public.allowed_users a on lower(a.email) = lower(u.email)
    where u.id = v_uid
  ) then
    raise exception 'Access restricted to allowlisted athletes.';
  end if;

  select coalesce(up.partner_nudge_enabled, false)
  into v_self_enabled
  from public.user_preferences up
  where up.user_id = v_uid;

  select u.id
  into v_partner_id
  from auth.users u
  join public.allowed_users a on lower(a.email) = lower(u.email)
  where u.id <> v_uid
  order by u.created_at asc
  limit 1;

  if v_partner_id is null then
    return jsonb_build_object(
      'partner_available', false,
      'self_enabled', coalesce(v_self_enabled, false),
      'partner_nudge_enabled', false,
      'display_name', null,
      'latest_day_rank', null,
      'streak_days', 0,
      'recent_nudges', '[]'::jsonb
    );
  end if;

  select coalesce(up.partner_nudge_enabled, false)
  into v_partner_enabled
  from public.user_preferences up
  where up.user_id = v_partner_id;

  select p.display_name
  into v_partner_name
  from public.profiles p
  where p.id = v_partner_id;

  if coalesce(v_self_enabled, false) and coalesce(v_partner_enabled, false) then
    select dc.day_rank
    into v_latest_rank
    from public.daily_checkins dc
    where dc.user_id = v_partner_id
    order by dc.checkin_date desc
    limit 1;

    select count(*)::int
    into v_streak_days
    from public.daily_checkins dc
    where dc.user_id = v_partner_id
      and dc.checkin_date >= (current_date - 30)
      and coalesce(dc.completion_pct, 0) >= 50;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', n.id,
        'sender_id', n.sender_id,
        'recipient_id', n.recipient_id,
        'is_from_me', (n.sender_id = v_uid),
        'message', n.message,
        'created_at', n.created_at
      )
      order by n.created_at desc
    ),
    '[]'::jsonb
  )
  into v_nudges
  from (
    select id, sender_id, recipient_id, message, created_at
    from public.partner_nudges
    where (sender_id = v_uid and recipient_id = v_partner_id)
       or (sender_id = v_partner_id and recipient_id = v_uid)
    order by created_at desc
    limit 10
  ) n;

  return jsonb_build_object(
    'partner_available', true,
    'self_enabled', coalesce(v_self_enabled, false),
    'partner_nudge_enabled', coalesce(v_partner_enabled, false),
    'display_name', case when coalesce(v_partner_enabled, false) then coalesce(v_partner_name, 'Partner') else null end,
    'latest_day_rank', v_latest_rank,
    'streak_days', coalesce(v_streak_days, 0),
    'recent_nudges', v_nudges
  );
end;
$$;

create or replace function public.send_partner_nudge(p_message text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_partner_id uuid;
  v_self_enabled boolean := false;
  v_partner_enabled boolean := false;
  v_msg text := trim(coalesce(p_message, ''));
  v_row public.partner_nudges%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  if not exists (
    select 1
    from auth.users u
    join public.allowed_users a on lower(a.email) = lower(u.email)
    where u.id = v_uid
  ) then
    raise exception 'Access restricted to allowlisted athletes.';
  end if;

  if char_length(v_msg) < 1 or char_length(v_msg) > 140 then
    raise exception 'Partner nudge message must be between 1 and 140 characters.';
  end if;

  select coalesce(up.partner_nudge_enabled, false)
  into v_self_enabled
  from public.user_preferences up
  where up.user_id = v_uid;

  if not coalesce(v_self_enabled, false) then
    raise exception 'Enable Partner Pulse in Settings before sending nudges.';
  end if;

  select u.id
  into v_partner_id
  from auth.users u
  join public.allowed_users a on lower(a.email) = lower(u.email)
  where u.id <> v_uid
  order by u.created_at asc
  limit 1;

  if v_partner_id is null then
    raise exception 'No allowlisted training partner found.';
  end if;

  select coalesce(up.partner_nudge_enabled, false)
  into v_partner_enabled
  from public.user_preferences up
  where up.user_id = v_partner_id;

  if not coalesce(v_partner_enabled, false) then
    raise exception 'Your partner has not opted into Partner Pulse yet.';
  end if;

  insert into public.partner_nudges (sender_id, recipient_id, message)
  values (v_uid, v_partner_id, v_msg)
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'sender_id', v_row.sender_id,
    'recipient_id', v_row.recipient_id,
    'is_from_me', true,
    'message', v_row.message,
    'created_at', v_row.created_at
  );
end;
$$;

revoke all on function public.get_partner_pulse() from public, anon;
revoke all on function public.send_partner_nudge(text) from public, anon;
grant execute on function public.get_partner_pulse() to authenticated;
grant execute on function public.send_partner_nudge(text) to authenticated;

-- Service-role read grants required for Smart Adaptive Reminders in dispatch-reminders
grant select on table public.user_preferences to service_role;
grant select on table public.habits to service_role;
grant select on table public.athlete_biometrics_log to service_role;
grant select on table public.daily_checkins to service_role;
grant select on table public.habit_completions to service_role;
grant select on table public.extra_food_logs to service_role;
grant select on table public.meal_schedule_blocks to service_role;
grant select on table public.meal_block_completions to service_role;
