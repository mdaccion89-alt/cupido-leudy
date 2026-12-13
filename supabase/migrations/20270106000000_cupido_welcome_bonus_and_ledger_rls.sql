-- One-time verification bonus: server-side, atomic, idempotent.
-- Also closes the open write path on the withdrawable ledger (cupido_balances).
BEGIN;

-- 1. The welcome coin flag the client already reads (it never existed in the DB).
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS welcome_bonus_claimed BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Ledger RLS: users can read only their own row; every write goes through a
--    SECURITY DEFINER function (credit_earnings / withdrawal requests).
ALTER TABLE public.cupido_balances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cupido balance read" ON public.cupido_balances;
DROP POLICY IF EXISTS "cupido balances owner read" ON public.cupido_balances;
CREATE POLICY "cupido balances owner read" ON public.cupido_balances
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1
        FROM public.user_roles AS r
       WHERE r.user_id = auth.uid()
         AND r.role::text IN ('admin', 'admin_supremo')
    )
  );

-- 3. Grant the welcome bonus exactly once: +500 coins and US$0.04 in the same
--    transaction, reusing cupido_credit_earnings for the ledger + mirrors.
CREATE OR REPLACE FUNCTION public.cupido_grant_welcome_bonus()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_claimed BOOLEAN;
  v_used BOOLEAN;
  v_result JSONB;
  v_withdrawable NUMERIC(20,6);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT COALESCE(welcome_bonus_claimed, FALSE), COALESCE(welcome_withdrawal_used, FALSE)
    INTO v_claimed, v_used
    FROM public.profiles
   WHERE id = v_uid
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF v_claimed OR v_used THEN
    SELECT COALESCE(balance, 0) INTO v_withdrawable
      FROM public.cupido_balances WHERE user_id = v_uid;
    RETURN jsonb_build_object(
      'awarded', 0,
      'duplicate', true,
      'withdrawable', COALESCE(v_withdrawable, 0)
    );
  END IF;

  v_result := public.cupido_credit_earnings(
    v_uid,
    500,
    'Bono de bienvenida verificado',
    'welcome-bonus:' || v_uid::text
  );

  -- The one-time flag is trigger-protected; allow this transaction to set it.
  PERFORM set_config('cupido.welcome_withdrawal_sync', 'on', true);
  UPDATE public.profiles
     SET welcome_bonus_claimed = TRUE,
         welcome_withdrawal_used = TRUE,
         is_verified = TRUE,
         verification_status = 'approved',
         updated_at = now()
   WHERE id = v_uid;

  RETURN v_result || jsonb_build_object(
    'claimed', COALESCE((v_result->>'awarded')::INTEGER, 0) > 0
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_grant_welcome_bonus() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_grant_welcome_bonus() TO authenticated;

COMMIT;
