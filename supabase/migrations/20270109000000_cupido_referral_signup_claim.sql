-- Referral rewards: register the referral at signup and let OAuth accounts claim
-- the code stored in the browser. Both paths reuse cupido_register_referral so the
-- reward rules (one per referee, 50/100 coins, no self-referral) stay in one place.
BEGIN;

-- Authenticated wrapper: the account id always comes from the session, never
-- from the client payload.
CREATE OR REPLACE FUNCTION public.cupido_claim_referral(_code TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN FALSE;
  END IF;
  RETURN public.cupido_register_referral(v_uid, _code);
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_claim_referral(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_claim_referral(TEXT) TO authenticated;

-- Email/phone signups carry referral_code in raw_user_meta_data. Runs after
-- handle_new_user (trigger names fire alphabetically) so the profile row exists.
-- A referral failure must never block the signup itself.
CREATE OR REPLACE FUNCTION public.cupido_apply_signup_referral()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := UPPER(BTRIM(COALESCE(NEW.raw_user_meta_data->>'referral_code', '')));
BEGIN
  IF v_code ~ '^[A-Z0-9]{6}$' THEN
    BEGIN
      PERFORM public.cupido_register_referral(NEW.id, v_code);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'cupido_apply_signup_referral failed for %: %', NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS zz_cupido_apply_signup_referral ON auth.users;
CREATE TRIGGER zz_cupido_apply_signup_referral
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.cupido_apply_signup_referral();

-- Idempotent: keep the referral table streamed so the referrer's counter and
-- coin balance update without a reload.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'cupido_referrals'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cupido_referrals;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
