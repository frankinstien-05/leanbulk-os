-- ============================================================
-- 006_add_tour_completed.sql
-- Tracks whether a user has seen or skipped the first-login App Tour.
-- ============================================================

alter table public.profiles
  add column if not exists tour_completed boolean not null default false;
