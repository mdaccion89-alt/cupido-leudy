-- Additive migration: paid Blue Likes + one-time $0.04 welcome withdrawal.
-- No existing table, function, policy or row is dropped or recreated here.
BEGIN;

-- 1. One-time welcome withdrawal flag (protected from client writes).
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS welcome_withdrawal_used BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS welcome_withdrawal_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.cupido_protect_welcome_withdrawal_flag()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND current_setting('cupido.welcome_withdrawal_sync', true) IS DISTINCT FROM 'on' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.welcome_withdrawal_used := COALESCE(NEW.welcome_withdrawal_used, FALSE);
      NEW.welcome_withdrawal_at := NULL;
    ELSE
      NEW.welcome_withdrawal_used := OLD.welcome_withdrawal_used;
      NEW.welcome_withdrawal_at := OLD.welcome_withdrawal_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cupido_profiles_protect_welcome_withdrawal ON public.profiles;
CREATE TRIGGER cupido_profiles_protect_welcome_withdrawal
  BEFORE INSERT OR UPDATE OF welcome_withdrawal_used, welcome_withdrawal_at
  ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.cupido_protect_welcome_withdrawal_flag();

-- 2. Mark withdrawals that came from the welcome bonus so a rejection can
--    refund coins (the welcome request never debits the USD ledger).
ALTER TABLE public.cupido_withdrawals
  ADD COLUMN IF NOT EXISTS is_welcome_bonus BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Blue Like history. Writes only happen through the SECURITY DEFINER RPC.
CREATE TABLE IF NOT EXISTS public.cupido_blue_likes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NOT NULL,
  target_id UUID NOT NULL,
  post_id UUID,
  coins_spent INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cupido_blue_likes_target_idx
  ON public.cupido_blue_likes (target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cupido_blue_likes_actor_idx
  ON public.cupido_blue_likes (actor_id, created_at DESC);

ALTER TABLE public.cupido_blue_likes ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.cupido_blue_likes TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.cupido_blue_likes FROM anon, authenticated;

DROP POLICY IF EXISTS cupido_blue_likes_read ON public.cupido_blue_likes;
CREATE POLICY cupido_blue_likes_read ON public.cupido_blue_likes
  FOR SELECT TO authenticated
  USING (
    auth.uid() IN (actor_id, target_id)
    OR public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'admin_supremo')
  );

-- 4. Send a paid Blue Like: 100 coins, recipient gets 20 coins, Admin Supremo free.
CREATE OR REPLACE FUNCTION public.cupido_send_blue_like(
  _target UUID,
  _post UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor UUID := auth.uid();
  v_target UUID := _target;
  post_author UUID;
  actor_name TEXT;
  is_supreme BOOLEAN;
  cost INTEGER := 100;
  current_balance INTEGER;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;

  IF _post IS NOT NULL THEN
    SELECT user_id INTO post_author FROM public.cupido_posts WHERE id = _post;
    IF post_author IS NULL THEN RAISE EXCEPTION 'POST_NOT_FOUND'; END IF;
    IF v_target IS NULL THEN v_target := post_author; END IF;
    IF v_target <> post_author THEN RAISE EXCEPTION 'TARGET_POST_MISMATCH'; END IF;
  END IF;

  IF v_target IS NULL OR v_target = actor THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_target) THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  is_supreme := lower(COALESCE(auth.jwt()->>'email', '')) = 'leudyfeliz81@gmail.com'
    OR public.has_role(actor, 'admin_supremo');

  IF is_supreme THEN
    cost := 0;
  ELSE
    INSERT INTO public.user_credits (user_id, balance)
    VALUES (actor, 0)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT balance INTO current_balance
    FROM public.user_credits
    WHERE user_id = actor
    FOR UPDATE;

    IF current_balance = -1 THEN
      cost := 0;
    ELSIF COALESCE(current_balance, 0) < cost THEN
      RAISE EXCEPTION 'INSUFFICIENT_COINS';
    ELSE
      UPDATE public.user_credits
      SET balance = balance - cost, updated_at = now()
      WHERE user_id = actor;
      INSERT INTO public.credit_transactions (user_id, delta, reason)
      VALUES (actor, -cost, 'Like azul enviado');
    END IF;
  END IF;

  -- Recipient reward: 20 coins per Blue Like received.
  INSERT INTO public.user_credits (user_id, balance)
  VALUES (v_target, 20)
  ON CONFLICT (user_id) DO UPDATE
    SET balance = CASE
        WHEN public.user_credits.balance = -1 THEN -1
        ELSE public.user_credits.balance + 20
      END,
      updated_at = now();
  INSERT INTO public.credit_transactions (user_id, delta, reason)
  VALUES (v_target, 20, 'Like azul recibido');

  INSERT INTO public.cupido_blue_likes (actor_id, target_id, post_id, coins_spent)
  VALUES (actor, v_target, _post, cost);

  SELECT COALESCE(NULLIF(btrim(p.display_name), ''), 'Alguien')
  INTO actor_name
  FROM public.profiles p
  WHERE p.id = actor;

  INSERT INTO public.notifications
    (user_id, title, body, kind, actor_id, target_id, action_url)
  VALUES (
    v_target,
    '💙 ¡Like azul!',
    COALESCE(actor_name, 'Alguien') || ' te envió un Like Azul y ganaste +20 monedas.',
    'blue_like',
    actor,
    COALESCE(_post, actor),
    CASE WHEN _post IS NOT NULL THEN '/muro?post=' || _post::TEXT ELSE '/perfil?userId=' || actor::TEXT END
  );

  SELECT balance INTO current_balance FROM public.user_credits WHERE user_id = actor;
  RETURN COALESCE(current_balance, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_send_blue_like(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_send_blue_like(UUID, UUID) TO authenticated;

-- 5. Claim the one-time $0.04 welcome withdrawal (500 coins) after verification.
CREATE OR REPLACE FUNCTION public.cupido_claim_welcome_withdrawal(_paypal_email TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor UUID := auth.uid();
  v_email TEXT := btrim(COALESCE(_paypal_email, ''));
  email_pattern CONSTANT TEXT := '^[^[:space:]@]+@[^[:space:]@.]+(\.[^[:space:]@.]+)+$';
  profile_row public.profiles%ROWTYPE;
  coin_balance INTEGER;
  is_supreme BOOLEAN;
  v_country TEXT;
  requests_today INTEGER;
  new_request_number INTEGER;
  new_priority TEXT;
  withdrawal_id UUID;
  cost INTEGER := 500;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF v_email = '' OR char_length(v_email) > 500 OR v_email !~ email_pattern THEN
    RAISE EXCEPTION 'INVALID_DESTINATION_EMAIL';
  END IF;

  SELECT * INTO profile_row FROM public.profiles WHERE id = actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;
  IF COALESCE(profile_row.welcome_withdrawal_used, FALSE) THEN
    RAISE EXCEPTION 'WELCOME_WITHDRAWAL_ALREADY_USED';
  END IF;
  IF NOT (
    COALESCE(profile_row.is_verified, FALSE)
    OR lower(COALESCE(profile_row.verification_status, '')) = 'approved'
  ) THEN
    RAISE EXCEPTION 'VERIFICATION_REQUIRED';
  END IF;

  is_supreme := lower(COALESCE(auth.jwt()->>'email', '')) = 'leudyfeliz81@gmail.com'
    OR public.has_role(actor, 'admin_supremo');

  INSERT INTO public.user_credits (user_id, balance)
  VALUES (actor, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT balance INTO coin_balance
  FROM public.user_credits
  WHERE user_id = actor
  FOR UPDATE;

  IF NOT is_supreme THEN
    IF COALESCE(coin_balance, 0) < cost THEN
      RAISE EXCEPTION 'INSUFFICIENT_COINS';
    END IF;
    UPDATE public.user_credits
    SET balance = balance - cost, updated_at = now()
    WHERE user_id = actor;
    INSERT INTO public.credit_transactions (user_id, delta, reason)
    VALUES (actor, -cost, 'Retiro de bienvenida');
  END IF;

  PERFORM set_config('cupido.welcome_withdrawal_sync', 'on', true);
  UPDATE public.profiles
  SET welcome_withdrawal_used = TRUE,
      welcome_withdrawal_at = now(),
      updated_at = now()
  WHERE id = actor;

  v_country := COALESCE(NULLIF(btrim(profile_row.country_code), ''), 'US');

  SELECT count(*)::INTEGER
  INTO requests_today
  FROM public.cupido_withdrawals
  WHERE user_id = actor
    AND created_at >= date_trunc('day', now())
    AND created_at < date_trunc('day', now()) + INTERVAL '1 day';
  new_request_number := COALESCE(requests_today, 0) + 1;
  new_priority := CASE WHEN new_request_number = 1 THEN 'same_day' ELSE 'additional_1_2_days' END;

  INSERT INTO public.cupido_withdrawals
    (user_id, amount, country_code, method, account_details, status,
     daily_request_number, delivery_priority, is_welcome_bonus)
  VALUES
    (actor, 0.04, v_country, 'PayPal', v_email, 'pending',
     new_request_number, new_priority, TRUE)
  RETURNING id INTO withdrawal_id;

  INSERT INTO public.notifications
    (user_id, title, body, kind, target_id, action_url)
  VALUES (
    actor,
    'Retiro de bienvenida solicitado',
    'Tu retiro de bienvenida de $0.04 está pendiente de aprobación por el Admin Supremo.',
    'welcome_withdrawal',
    withdrawal_id,
    '/tienda'
  );

  RETURN withdrawal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_claim_welcome_withdrawal(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_claim_welcome_withdrawal(TEXT) TO authenticated;

-- 6. Replace the withdrawal review only to refund a rejected welcome bonus in
--    coins instead of USD. All other behavior is unchanged.
CREATE OR REPLACE FUNCTION public.cupido_review_withdrawal(_id UUID, _approve BOOLEAN)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  withdrawal_row public.cupido_withdrawals%ROWTYPE;
  official_user UUID;
BEGIN
  IF lower(COALESCE(auth.jwt()->>'email', '')) <> 'leudyfeliz81@gmail.com'
     AND NOT public.has_role(auth.uid(), 'admin')
     AND NOT public.has_role(auth.uid(), 'admin_supremo') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT *
  INTO withdrawal_row
  FROM public.cupido_withdrawals
  WHERE id = _id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_PENDING'; END IF;

  UPDATE public.cupido_withdrawals
  SET status = CASE WHEN _approve THEN 'pagado' ELSE 'rejected' END,
      reviewed_at = now()
  WHERE id = _id;

  IF NOT _approve THEN
    IF COALESCE(withdrawal_row.is_welcome_bonus, FALSE) THEN
      -- Welcome requests never debited the USD ledger: give the 500 coins back.
      INSERT INTO public.user_credits (user_id, balance)
      VALUES (withdrawal_row.user_id, 500)
      ON CONFLICT (user_id) DO UPDATE
        SET balance = public.user_credits.balance + 500, updated_at = now();
      INSERT INTO public.credit_transactions (user_id, delta, reason)
      VALUES (withdrawal_row.user_id, 500, 'Reembolso retiro de bienvenida');

      PERFORM set_config('cupido.welcome_withdrawal_sync', 'on', true);
      UPDATE public.profiles
      SET welcome_withdrawal_used = FALSE,
          welcome_withdrawal_at = NULL,
          updated_at = now()
      WHERE id = withdrawal_row.user_id;
    ELSE
      INSERT INTO public.cupido_balances (user_id, balance, updated_at)
      VALUES (withdrawal_row.user_id, withdrawal_row.amount, now())
      ON CONFLICT (user_id) DO UPDATE
        SET balance = public.cupido_balances.balance + EXCLUDED.balance,
            updated_at = now();
    END IF;
    RETURN;
  END IF;

  SELECT p.id
  INTO official_user
  FROM public.profiles p
  WHERE lower(p.email) = 'leudyfeliz81@gmail.com'
  ORDER BY p.created_at
  LIMIT 1;

  INSERT INTO public.notifications
    (user_id, title, body, kind, actor_id, target_id, action_url)
  VALUES
    (
      withdrawal_row.user_id,
      'Pagado',
      'Tu retiro fue pagado por el perfil oficial Moneda de Oro.',
      'withdrawal_paid',
      official_user,
      withdrawal_row.id,
      '/tienda'
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.cupido_review_withdrawal(UUID, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
