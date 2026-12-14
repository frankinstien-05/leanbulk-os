-- ============================================================
-- 010_four_voices_and_clean_hydration.sql
-- Narrow AI Coach voice presets to 2 Male + 2 Female (including
-- Iron Man-inspired FRIDAY), and normalize legacy voice IDs.
-- ============================================================

alter table public.user_preferences
  drop constraint if exists user_preferences_ai_voice_preset_check;

update public.user_preferences
set ai_voice_preset = case
  when ai_voice_preset in ('indian_english', 'indian_male') then 'indian_male'
  when ai_voice_preset in ('british_pro', 'british_male') then 'british_male'
  when ai_voice_preset = 'calm_female' then 'calm_female'
  else 'friday_female'
end;

alter table public.user_preferences
  add constraint user_preferences_ai_voice_preset_check
  check (ai_voice_preset in ('indian_male', 'british_male', 'friday_female', 'calm_female'));

alter table public.user_preferences
  alter column ai_voice_preset set default 'friday_female';
