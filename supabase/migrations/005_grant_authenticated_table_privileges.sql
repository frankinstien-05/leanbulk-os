-- ============================================================
-- 005_grant_authenticated_table_privileges.sql
-- Grants table privileges to `authenticated` role while RLS
-- strictly enforces auth.uid() = user_id on every row, and keeps
-- allowed_users completely locked down.
-- ============================================================

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Keep allowed_users completely inaccessible to client roles
revoke all on table public.allowed_users from anon, authenticated, public;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
