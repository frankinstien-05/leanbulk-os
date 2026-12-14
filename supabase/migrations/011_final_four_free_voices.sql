-- ============================================================
-- 011_final_four_free_voices.sql
-- Sets the final 4 unlimited-free AI Coach voices:
-- 2 Male ('us_male', 'british_male') +
-- 2 Female ('friday_female', 'calm_female' [English US]).
-- ============================================================

alter table public.user_preferences
  drop constraint if exists user_preferences_ai_voice_preset_check;

update public.user_preferences
set ai_voice_preset = case
  when ai_voice_preset = 'friday_female' then 'friday_female'
  when ai_voice_preset = 'calm_female' then 'calm_female'
  when ai_voice_preset in ('british_male', 'british_pro') then 'british_male'
  else 'us_male'
end;

alter table public.user_preferences
  add constraint user_preferences_ai_voice_preset_check
  check (ai_voice_preset in ('us_male', 'british_male', 'friday_female', 'calm_female'));

alter table public.user_preferences
  alter column ai_voice_preset set default 'friday_female';
