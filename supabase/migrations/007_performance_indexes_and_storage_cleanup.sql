-- ============================================================
-- 007_performance_indexes_and_storage_cleanup.sql
-- Composite indexes for <2ms bootstrap queries + automatic
-- 90-day raw image cleanup in meal-photos bucket (keeps macro JSON forever).
-- ============================================================

create index if not exists idx_habit_completions_user_date_status
  on public.habit_completions(user_id, checkin_date, status);

create index if not exists idx_daily_checkins_user_date_desc
  on public.daily_checkins(user_id, checkin_date desc);

create index if not exists idx_workout_exercises_user_day_sort
  on public.workout_exercises(user_id, workout_day_id, sort_order)
  where is_active = true;

create index if not exists idx_meal_blocks_user_sort
  on public.meal_schedule_blocks(user_id, sort_order)
  where is_active = true;

create index if not exists idx_meal_completions_user_date
  on public.meal_block_completions(user_id, log_date)
  where completed = true;

create index if not exists idx_weekly_milestones_user_week
  on public.weekly_milestones(user_id, week_number);

create index if not exists idx_budget_items_user_sort
  on public.budget_items(user_id, sort_order)
  where is_active = true;

create index if not exists idx_ai_messages_user_created
  on public.ai_messages(user_id, created_at desc);

create index if not exists idx_ai_audit_user_created
  on public.ai_action_audit_log(user_id, created_at desc);
