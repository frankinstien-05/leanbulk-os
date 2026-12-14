-- ============================================================
-- seed.sql — Allowlist Bootstrap for 2 Private Athletes
-- ============================================================

insert into public.allowed_users (email, label)
values
  ('kmanoj12623@gmail.com', 'User A (Primary Owner)'),
  ('friend@leanbulk.local', 'User B (Invited Athlete — replace with friend email when ready)')
on conflict (email) do update set label = excluded.label;
