BEGIN;

-- ============================================================
-- Cupido Leudy - Dos billeteras independientes.
--
-- 1) Juegos & Encuestas siguen usando cupido_balances (USD).
-- 2) Creador estrena cupido_creator_balances (USD), acreditada por
--    regalos y likes azules, con su propio muro de retiro.
-- 3) El dado entrega 1-6 monedas reales (server-side).
-- ============================================================

-- ------------------------------------------------------------
-- Billetera Creador
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cupido_creator_balances (
  user_id UUID PRIMARY KEY,
  balance NUMERIC(20,6) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cupido_creator_earnings_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  amount_usd NUMERIC(20,6) NOT NULL,
  reason TEXT NOT NULL,
  source_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cupido_creator_earnings_log_user_idx
  ON public.cupido_creator_earnings_log (user_id, created_at DESC);

ALTER TABLE public.cupido_creator_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cupido_creator_earnings_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cupido_creator_balances_read ON public.cupido_creator_balances;
CREATE POLICY cupido_creator_balances_read ON public.cupido_creator_balances
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS cupido_creator_earnings_log_read ON public.cupido_creator_earnings_log;
CREATE POLICY cupido_creator_earnings_log_read ON public.cupido_creator_earnings_log
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON TABLE public.cupido_creator_balances FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.cupido_creator_earnings_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cupido_creator_balances TO authenticated;
GRANT SELECT ON TABLE public.cupido_creator_earnings_log TO authenticated;

-- ------------------------------------------------------------
-- Crédito de ganancias del creador (USD nativo + envoltura en monedas)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cupido_credit_creator_usd(
  _user_id UUID,
  _usd NUMERIC,
  _reason TEXT,
  _source_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_usd NUMERIC(20,6) := ROUND(COALESCE(_usd, 0), 6);
  v_balance NUMERIC(20,6);
  v_log_id UUID;
BEGIN
  IF _user_id IS NULL OR v_usd <= 0 THEN
    RETURN jsonb_build_object('credited', false, 'usd', 0, 'balance', NULL);
  END IF;

  IF _source_key IS NOT NULL THEN
    INSERT INTO public.cupido_creator_earnings_log (user_id, amount_usd, reason, source_key)
    VALUES (_user_id, v_usd, COALESCE(_reason, 'Ganancia de creador'), _source_key)
    ON CONFLICT (source_key) DO NOTHING
    RETURNING id INTO v_log_id;

    IF v_log_id IS NULL THEN
      SELECT balance INTO v_balance
      FROM public.cupido_creator_balances
      WHERE user_id = _user_id;
      RETURN jsonb_build_object(
        'credited', false,
        'duplicate', true,
        'usd', v_usd,
        'balance', COALESCE(v_balance, 0)
      );
    END IF;
  ELSE
    INSERT INTO public.cupido_creator_earnings_log (user_id, amount_usd, reason)
    VALUES (_user_id, v_usd, COALESCE(_reason, 'Ganancia de creador'));
  END IF;

  INSERT INTO public.cupido_creator_balances (user_id, balance, updated_at)
  VALUES (_user_id, v_usd, now())
  ON CONFLICT (user_id) DO UPDATE
    SET balance = public.cupido_creator_balances.balance + EXCLUDED.balance,
        updated_at = now()
  RETURNING balance INTO v_balance;

  RETURN jsonb_build_object('credited', true, 'usd', v_usd, 'balance', v_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.cupido_credit_creator_earnings(
  _user_id UUID,
  _coins INTEGER,
  _reason TEXT,
  _source_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF _user_id IS NULL OR COALESCE(_coins, 0) <= 0 THEN
    RETURN jsonb_build_object('credited', false, 'coins', 0, 'usd', 0, 'balance', NULL);
  END IF;

  v_result := public.cupido_credit_creator_usd(
    _user_id,
    ROUND(_coins / 12500.0, 6),
    _reason,
    _source_key
  );

  RETURN v_result || jsonb_build_object('coins', _coins);
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_credit_creator_usd(UUID, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cupido_credit_creator_earnings(UUID, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- cupido_withdrawals: distinguir el muro de origen
-- ------------------------------------------------------------
ALTER TABLE public.cupido_withdrawals
  ADD COLUMN IF NOT EXISTS wallet_type TEXT NOT NULL DEFAULT 'earnings';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cupido_withdrawals_wallet_type_check'
  ) THEN
    ALTER TABLE public.cupido_withdrawals
      ADD CONSTRAINT cupido_withdrawals_wallet_type_check
      CHECK (wallet_type IN ('earnings', 'creator'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS cupido_withdrawals_user_wallet_idx
  ON public.cupido_withdrawals (user_id, wallet_type, created_at DESC);

-- ------------------------------------------------------------
-- Retiro de la billetera Creador
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cupido_request_creator_withdrawal(
  _amount NUMERIC,
  _country_code TEXT,
  _method TEXT,
  _account_details TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_id UUID := auth.uid();
  available NUMERIC(20,6);
  withdrawal_id UUID;
  method_key TEXT := lower(btrim(COALESCE(_method, '')));
  destination TEXT := btrim(COALESCE(_account_details, ''));
  email_pattern CONSTANT TEXT := '^[^[:space:]@]+@[^[:space:]@.]+(\.[^[:space:]@.]+)+$';
  phone_digits TEXT;
  destination_lines TEXT[];
  requests_today INTEGER;
  new_request_number INTEGER;
  new_priority TEXT;
BEGIN
  IF current_id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;
  IF _amount IS NULL OR _amount::TEXT = 'NaN' OR _amount < 0.01 THEN
    RAISE EXCEPTION 'MINIMUM_WITHDRAWAL_USD_0_01';
  END IF;
  IF _amount <> round(_amount, 2) THEN
    RAISE EXCEPTION 'INVALID_WITHDRAWAL_AMOUNT';
  END IF;
  IF NULLIF(btrim(COALESCE(_country_code, '')), '') IS NULL
     OR method_key = ''
     OR destination = '' THEN
    RAISE EXCEPTION 'WITHDRAWAL_DETAILS_REQUIRED';
  END IF;
  IF char_length(destination) > 500 THEN
    RAISE EXCEPTION 'WITHDRAWAL_DESTINATION_TOO_LONG';
  END IF;

  IF method_key ~ '(paypal|payoneer)' THEN
    IF destination !~ email_pattern THEN
      RAISE EXCEPTION 'INVALID_DESTINATION_EMAIL';
    END IF;
  ELSIF method_key ~ 'zelle' THEN
    phone_digits := regexp_replace(destination, '[^0-9]', '', 'g');
    IF destination !~ email_pattern
       AND NOT (
         destination ~ '^[+0-9().[:space:]-]+$'
         AND char_length(phone_digits) BETWEEN 10 AND 15
       ) THEN
      RAISE EXCEPTION 'INVALID_ZELLE_DESTINATION';
    END IF;
  ELSIF method_key ~ '(transferencia bancaria|banco rd|bank rd|bank transfer|wire transfer)' THEN
    destination_lines := string_to_array(destination, E'\n');
    IF COALESCE(destination_lines[1], '') !~* '^Banco:[[:space:]]*[^[:space:]]'
       OR COALESCE(destination_lines[2], '') !~* '^Titular:[[:space:]]*[^[:space:]]'
       OR COALESCE(destination_lines[3], '') !~* '^N[uú]mero de cuenta:[[:space:]]*[^[:space:]]' THEN
      RAISE EXCEPTION 'BANK_DESTINATION_REQUIRED';
    END IF;
  ELSIF method_key ~ '(binance|usdt|crypto|cripto|wallet|billetera)' THEN
    IF destination !~ '^[A-Za-z0-9._:-]{6,128}$' THEN
      RAISE EXCEPTION 'INVALID_CRYPTO_DESTINATION';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(current_id::TEXT, 0));

  SELECT count(*)::INTEGER
    INTO requests_today
    FROM public.cupido_withdrawals
   WHERE user_id = current_id
     AND created_at >= date_trunc('day', now())
     AND created_at < date_trunc('day', now()) + INTERVAL '1 day';
  new_request_number := COALESCE(requests_today, 0) + 1;
  new_priority := CASE
    WHEN new_request_number = 1 THEN 'same_day'
    ELSE 'additional_1_2_days'
  END;

  SELECT balance
    INTO available
    FROM public.cupido_creator_balances
   WHERE user_id = current_id
   FOR UPDATE;
  IF COALESCE(available, 0) < _amount THEN
    RAISE EXCEPTION 'INSUFFICIENT_CREATOR_BALANCE';
  END IF;

  UPDATE public.cupido_creator_balances
     SET balance = balance - _amount,
         updated_at = now()
   WHERE user_id = current_id;

  INSERT INTO public.cupido_withdrawals
    (user_id, amount, country_code, method, account_details, status,
     daily_request_number, delivery_priority, wallet_type)
  VALUES
    (current_id, _amount, upper(btrim(_country_code)), btrim(_method), destination, 'pending',
     new_request_number, new_priority, 'creator')
  RETURNING id INTO withdrawal_id;

  RETURN withdrawal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_request_creator_withdrawal(NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_request_creator_withdrawal(NUMERIC, TEXT, TEXT, TEXT) TO authenticated;

-- ------------------------------------------------------------
-- Revisión de retiros: reembolsar a la billetera correcta
-- ------------------------------------------------------------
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
    ELSIF withdrawal_row.wallet_type = 'creator' THEN
      INSERT INTO public.cupido_creator_balances (user_id, balance, updated_at)
      VALUES (withdrawal_row.user_id, withdrawal_row.amount, now())
      ON CONFLICT (user_id) DO UPDATE
        SET balance = public.cupido_creator_balances.balance + EXCLUDED.balance,
            updated_at = now();
      INSERT INTO public.cupido_creator_earnings_log (user_id, amount_usd, reason)
      VALUES (withdrawal_row.user_id, withdrawal_row.amount, 'Reembolso retiro Creador');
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

-- ------------------------------------------------------------
-- Regalos: ahora pagan a la billetera Creador
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cupido_transfer_gift(_receiver UUID, _gift_id TEXT, _room UUID DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  sender UUID := auth.uid();
  gift public.cupido_gifts%ROWTYPE;
  send_id UUID;
  is_admin BOOLEAN;
BEGIN
  IF sender IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF _receiver IS NULL OR _receiver = sender THEN RAISE EXCEPTION 'INVALID_RECEIVER'; END IF;

  SELECT *
  INTO gift
  FROM public.cupido_gifts
  WHERE id = _gift_id
    AND sort_order BETWEEN 1 AND 99
    AND credits BETWEEN 10 AND 5000;

  IF NOT FOUND THEN RAISE EXCEPTION 'GIFT_NOT_FOUND'; END IF;

  IF _room IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.cupido_live_rooms
    WHERE id = _room AND host_id = _receiver AND is_live
  ) THEN
    RAISE EXCEPTION 'LIVE_NOT_ACTIVE';
  END IF;

  is_admin := public.has_role(sender, 'admin') OR public.has_role(sender, 'admin_supremo');
  IF gift.credits > 500
     AND NOT is_admin
     AND NOT EXISTS (
       SELECT 1
       FROM public.paypal_orders
       WHERE user_id = sender AND status = 'captured'
     ) THEN
    RAISE EXCEPTION 'PURCHASE_REQUIRED';
  END IF;

  PERFORM public.consume_credits(gift.credits, 'Regalo Cupido: ' || gift.name);

  INSERT INTO public.cupido_gift_sends (sender_id, receiver_id, gift_id, credits, cash_value)
  VALUES (sender, _receiver, gift.id, gift.credits, gift.cash)
  RETURNING id INTO send_id;

  PERFORM public.cupido_credit_creator_usd(
    _receiver,
    gift.cash,
    'Regalo recibido: ' || gift.name,
    'gift:' || send_id::TEXT
  );

  INSERT INTO public.notifications (user_id, title, body, kind, actor_id, target_id)
  VALUES (
    _receiver,
    'Recibiste un regalo',
    'Tu billetera de Creador se actualizó con un regalo de Cupido.',
    CASE WHEN _room IS NULL THEN 'gift' ELSE 'live_gift' END,
    sender,
    send_id
  );

  RETURN send_id;
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_transfer_gift(UUID, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_transfer_gift(UUID, TEXT, UUID) TO authenticated;

-- ------------------------------------------------------------
-- Like azul: el receptor gana USD en su billetera Creador.
-- Las 20 monedas gastables que ya otorga cupido_send_blue_like
-- se mantienen intactas.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cupido_blue_like_creator_credit_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.cupido_credit_creator_earnings(
    NEW.target_id,
    20,
    'Like azul recibido',
    'blue_like:' || NEW.id::TEXT
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cupido_blue_like_creator_credit ON public.cupido_blue_likes;
CREATE TRIGGER cupido_blue_like_creator_credit
  AFTER INSERT ON public.cupido_blue_likes
  FOR EACH ROW
  EXECUTE FUNCTION public.cupido_blue_like_creator_credit_trigger();

-- ------------------------------------------------------------
-- Dado: 1-6 monedas reales (antes 5/15/25/50)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cupido_play_game_plus(
  _game TEXT,
  _payload JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor UUID := auth.uid();
  game_key TEXT := lower(btrim(COALESCE(_game, '')));
  plays_today INTEGER;
  reward INTEGER := 0;
  label TEXT;
  chance DOUBLE PRECISION;
  v_result JSONB;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;

  IF game_key NOT IN ('trivia', 'ruleta', 'raspa', 'cofre', 'dado') THEN
    RAISE EXCEPTION 'UNKNOWN_GAME';
  END IF;

  SELECT count(*)::INTEGER
    INTO plays_today
    FROM public.credit_transactions
   WHERE user_id = actor
     AND reason LIKE 'Juego:%'
     AND created_at >= date_trunc('day', now())
     AND created_at < date_trunc('day', now()) + INTERVAL '1 day';

  IF COALESCE(plays_today, 0) >= 20 THEN
    RAISE EXCEPTION 'GAME_DAILY_LIMIT';
  END IF;

  IF game_key = 'trivia' THEN
    label := 'Trivia';
    reward := CASE WHEN COALESCE((_payload->>'correct')::BOOLEAN, FALSE) THEN 15 ELSE 0 END;
  ELSIF game_key = 'ruleta' THEN
    label := 'Ruleta';
    reward := (ARRAY[5, 10, 15, 20, 30, 50])[1 + floor(random() * 6)::INTEGER];
  ELSIF game_key = 'raspa' THEN
    label := 'Raspa y gana';
    chance := random();
    reward := CASE WHEN chance < 0.10 THEN 100 WHEN chance < 0.50 THEN 10 ELSE 5 END;
  ELSIF game_key = 'cofre' THEN
    label := 'Cofre';
    reward := (ARRAY[10, 25, 50, 100])[1 + floor(random() * 4)::INTEGER];
  ELSE
    label := 'Dado';
    reward := 1 + floor(random() * 6)::INTEGER;
  END IF;

  v_result := public.cupido_credit_earnings(
    actor,
    reward,
    'Juego:' || label,
    NULL
  );

  RETURN v_result || jsonb_build_object(
    'ok', true,
    'game', game_key,
    'reward', reward
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_play_game_plus(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_play_game_plus(TEXT, JSONB) TO authenticated;

-- La versión antigua devuelve solo el premio: delega en la nueva.
CREATE OR REPLACE FUNCTION public.cupido_play_game(
  _game TEXT,
  _payload JSONB DEFAULT '{}'::jsonb
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  v_result := public.cupido_play_game_plus(_game, _payload);
  RETURN COALESCE((v_result->>'awarded')::INTEGER, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_play_game(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_play_game(TEXT, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
