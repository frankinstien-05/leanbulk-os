-- ============================================================
-- 1-Step Rollback for 013_remove_partner_pulse.sql
-- Restores user_preferences.partner_nudge_enabled,
-- public.partner_nudges (with forced RLS), and the
-- get_partner_pulse() / send_partner_nudge(text) RPCs.
-- ============================================================

BEGIN;

ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS partner_nudge_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.partner_nudges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  recipient_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 140),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_nudges_pair_created
  ON public.partner_nudges(recipient_id, sender_id, created_at DESC);

ALTER TABLE public.partner_nudges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_nudges FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own partner_nudges" ON public.partner_nudges;
CREATE POLICY "Users read own partner_nudges"
ON public.partner_nudges FOR SELECT
USING (auth.uid() = sender_id OR auth.uid() = recipient_id);

DROP POLICY IF EXISTS "Users insert own partner_nudges" ON public.partner_nudges;
CREATE POLICY "Users insert own partner_nudges"
ON public.partner_nudges FOR INSERT
WITH CHECK (auth.uid() = sender_id);

GRANT SELECT, INSERT ON TABLE public.partner_nudges TO authenticated;

CREATE OR REPLACE FUNCTION public.get_partner_pulse()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_partner_id uuid;
  v_self_enabled boolean := false;
  v_partner_enabled boolean := false;
  v_partner_name text := null;
  v_latest_rank text := null;
  v_streak_days int := 0;
  v_nudges jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM auth.users u
    JOIN public.allowed_users a ON lower(a.email) = lower(u.email)
    WHERE u.id = v_uid
  ) THEN
    RAISE EXCEPTION 'Access restricted to allowlisted athletes.';
  END IF;

  SELECT coalesce(up.partner_nudge_enabled, false)
  INTO v_self_enabled
  FROM public.user_preferences up
  WHERE up.user_id = v_uid;

  SELECT u.id
  INTO v_partner_id
  FROM auth.users u
  JOIN public.allowed_users a ON lower(a.email) = lower(u.email)
  WHERE u.id <> v_uid
  ORDER BY u.created_at ASC
  LIMIT 1;

  IF v_partner_id IS NULL THEN
    RETURN jsonb_build_object(
      'partner_available', false,
      'self_enabled', coalesce(v_self_enabled, false),
      'partner_nudge_enabled', false,
      'display_name', null,
      'latest_day_rank', null,
      'streak_days', 0,
      'recent_nudges', '[]'::jsonb
    );
  END IF;

  SELECT coalesce(up.partner_nudge_enabled, false)
  INTO v_partner_enabled
  FROM public.user_preferences up
  WHERE up.user_id = v_partner_id;

  SELECT p.display_name
  INTO v_partner_name
  FROM public.profiles p
  WHERE p.id = v_partner_id;

  IF coalesce(v_self_enabled, false) AND coalesce(v_partner_enabled, false) THEN
    SELECT dc.day_rank
    INTO v_latest_rank
    FROM public.daily_checkins dc
    WHERE dc.user_id = v_partner_id
    ORDER BY dc.checkin_date DESC
    LIMIT 1;

    SELECT count(*)::int
    INTO v_streak_days
    FROM public.daily_checkins dc
    WHERE dc.user_id = v_partner_id
      AND dc.checkin_date >= (current_date - 30)
      AND coalesce(dc.completion_pct, 0) >= 50;
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', n.id,
        'sender_id', n.sender_id,
        'recipient_id', n.recipient_id,
        'is_from_me', (n.sender_id = v_uid),
        'message', n.message,
        'created_at', n.created_at
      )
      ORDER BY n.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_nudges
  FROM (
    SELECT id, sender_id, recipient_id, message, created_at
    FROM public.partner_nudges
    WHERE (sender_id = v_uid AND recipient_id = v_partner_id)
       OR (sender_id = v_partner_id AND recipient_id = v_uid)
    ORDER BY created_at DESC
    LIMIT 10
  ) n;

  RETURN jsonb_build_object(
    'partner_available', true,
    'self_enabled', coalesce(v_self_enabled, false),
    'partner_nudge_enabled', coalesce(v_partner_enabled, false),
    'display_name', CASE WHEN coalesce(v_partner_enabled, false) THEN coalesce(v_partner_name, 'Partner') ELSE null END,
    'latest_day_rank', v_latest_rank,
    'streak_days', coalesce(v_streak_days, 0),
    'recent_nudges', v_nudges
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.send_partner_nudge(p_message text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_partner_id uuid;
  v_self_enabled boolean := false;
  v_partner_enabled boolean := false;
  v_msg text := trim(coalesce(p_message, ''));
  v_row public.partner_nudges%rowtype;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM auth.users u
    JOIN public.allowed_users a ON lower(a.email) = lower(u.email)
    WHERE u.id = v_uid
  ) THEN
    RAISE EXCEPTION 'Access restricted to allowlisted athletes.';
  END IF;

  IF char_length(v_msg) < 1 OR char_length(v_msg) > 140 THEN
    RAISE EXCEPTION 'Partner nudge message must be between 1 and 140 characters.';
  END IF;

  SELECT coalesce(up.partner_nudge_enabled, false)
  INTO v_self_enabled
  FROM public.user_preferences up
  WHERE up.user_id = v_uid;

  IF NOT coalesce(v_self_enabled, false) THEN
    RAISE EXCEPTION 'Enable Partner Pulse in Settings before sending nudges.';
  END IF;

  SELECT u.id
  INTO v_partner_id
  FROM auth.users u
  JOIN public.allowed_users a ON lower(a.email) = lower(u.email)
  WHERE u.id <> v_uid
  ORDER BY u.created_at ASC
  LIMIT 1;

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'No allowlisted training partner found.';
  END IF;

  SELECT coalesce(up.partner_nudge_enabled, false)
  INTO v_partner_enabled
  FROM public.user_preferences up
  WHERE up.user_id = v_partner_id;

  IF NOT coalesce(v_partner_enabled, false) THEN
    RAISE EXCEPTION 'Your partner has not opted into Partner Pulse yet.';
  END IF;

  INSERT INTO public.partner_nudges (sender_id, recipient_id, message)
  VALUES (v_uid, v_partner_id, v_msg)
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'sender_id', v_row.sender_id,
    'recipient_id', v_row.recipient_id,
    'is_from_me', true,
    'message', v_row.message,
    'created_at', v_row.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_partner_pulse() FROM public, anon;
REVOKE ALL ON FUNCTION public.send_partner_nudge(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_partner_pulse() TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_partner_nudge(text) TO authenticated;

COMMIT;
