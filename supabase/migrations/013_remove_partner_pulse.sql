-- Cleanly remove the retired 2-user Partner Pulse feature without touching user workout/nutrition data.

DROP FUNCTION IF EXISTS public.send_partner_nudge(TEXT);
DROP FUNCTION IF EXISTS public.get_partner_pulse();
DROP TABLE IF EXISTS public.partner_nudges CASCADE;

ALTER TABLE IF EXISTS public.user_preferences
  DROP COLUMN IF EXISTS partner_nudge_enabled;
