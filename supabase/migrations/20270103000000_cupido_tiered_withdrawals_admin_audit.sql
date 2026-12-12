-- Tiered withdrawal center + full admin audit support.
-- 1) Store a coarse device signature with login metadata (admin audit).
-- 2) Enforce a single US$0.01 "test" withdrawal per account, ever.
-- 3) Let the secondary admin account reach every admin RLS policy and role check.

ALTER TABLE public.cupido_login_metadata
  ADD COLUMN IF NOT EXISTS device_info TEXT;

DROP FUNCTION IF EXISTS public.cupido_update_login_metadata(TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.cupido_update_login_metadata(
  _country TEXT,
  _language TEXT,
  _ip TEXT DEFAULT NULL,
  _device TEXT DEFAULT NULL
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  INSERT INTO public.cupido_login_metadata (user_id, country_code, language_code, last_ip, device_info, updated_at)
  VALUES (
    auth.uid(),
    upper(left(COALESCE(_country, ''), 2)),
    left(COALESCE(_language, ''), 12),
    CASE WHEN COALESCE(_ip, '') ~ '^[0-9a-fA-F:.]+$' THEN _ip::INET ELSE NULL END,
    left(COALESCE(_device, ''), 300),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    country_code = EXCLUDED.country_code,
    language_code = EXCLUDED.language_code,
    last_ip = COALESCE(EXCLUDED.last_ip, public.cupido_login_metadata.last_ip),
    device_info = COALESCE(NULLIF(EXCLUDED.device_info, ''), public.cupido_login_metadata.device_info),
    updated_at = now();
END;
$$;

GRANT EXECUTE ON FUNCTION public.cupido_update_login_metadata(TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- One US$0.01 test withdrawal per user, enforced at the table level so it
-- holds for both the instant and the standard RPC paths.
CREATE OR REPLACE FUNCTION public.cupido_enforce_single_test_withdrawal()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.amount <= 0.01 AND EXISTS (
    SELECT 1
      FROM public.cupido_withdrawals
     WHERE user_id = NEW.user_id
       AND amount <= 0.01
       AND id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'TEST_WITHDRAWAL_ALREADY_USED';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cupido_enforce_single_test_withdrawal ON public.cupido_withdrawals;
CREATE TRIGGER cupido_enforce_single_test_withdrawal
BEFORE INSERT ON public.cupido_withdrawals
FOR EACH ROW EXECUTE FUNCTION public.cupido_enforce_single_test_withdrawal();

-- Grant the secondary admin the supreme role so every role-based policy
-- (has_role(..., 'admin_supremo')) already covers it.
INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin_supremo'
  FROM auth.users
 WHERE lower(COALESCE(email, '')) = 'goldcash979@gmail.com'
ON CONFLICT DO NOTHING;

-- Any remaining policy that gates on the primary admin email gets the
-- secondary admin email added, preserving the original expression.
DO $$
DECLARE
  pol RECORD;
  new_qual TEXT;
  new_check TEXT;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname, cmd, qual, with_check
      FROM pg_policies
     WHERE schemaname = 'public'
       AND (
         COALESCE(qual, '') LIKE '%leudyfeliz81@gmail.com%'
         OR COALESCE(with_check, '') LIKE '%leudyfeliz81@gmail.com%'
       )
  LOOP
    new_qual := CASE
      WHEN pol.qual IS NULL THEN NULL
      ELSE '(' || pol.qual || ') OR lower(COALESCE(auth.jwt() ->> ''email'', '''')) = ''goldcash979@gmail.com'''
    END;
    new_check := CASE
      WHEN pol.with_check IS NULL THEN NULL
      ELSE '(' || pol.with_check || ') OR lower(COALESCE(auth.jwt() ->> ''email'', '''')) = ''goldcash979@gmail.com'''
    END;

    IF pol.cmd = 'SELECT' OR pol.cmd = 'DELETE' THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I USING (%s)', pol.policyname, pol.schemaname, pol.tablename, new_qual);
    ELSIF pol.cmd = 'INSERT' THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I WITH CHECK (%s)', pol.policyname, pol.schemaname, pol.tablename, new_check);
    ELSE
      EXECUTE format('ALTER POLICY %I ON %I.%I USING (%s) WITH CHECK (%s)', pol.policyname, pol.schemaname, pol.tablename, COALESCE(new_qual, 'true'), COALESCE(new_check, new_qual, 'true'));
    END IF;
  END LOOP;
END $$;
