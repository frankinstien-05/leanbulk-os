-- ============================================================
-- 004_allow_zero_unset_biometrics.sql
-- Allows 0 for initial unset athlete body metrics so athletes
-- enter their own starting weight, height, age, and tape stats.
-- ============================================================

alter table public.athlete_biometrics_log
  drop constraint if exists athlete_biometrics_log_age_years_check,
  drop constraint if exists athlete_biometrics_log_height_cm_check,
  drop constraint if exists athlete_biometrics_log_weight_kg_check;

alter table public.athlete_biometrics_log
  add constraint athlete_biometrics_log_age_years_check check (age_years is null or age_years between 0 and 100),
  add constraint athlete_biometrics_log_height_cm_check check (height_cm is null or height_cm between 0 and 250),
  add constraint athlete_biometrics_log_weight_kg_check check (weight_kg between 0 and 300);
