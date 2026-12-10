BEGIN;

-- ============================================================
-- Cupido Leudy — Juegos, retiro instantáneo y transparencia.
--
-- ADITIVO: no altera tablas existentes, no borra datos y no toca
-- chat, perfiles, PayPal ni el Admin Supremo. Solo agrega funciones
-- RPC nuevas sobre los ledgers existentes (user_credits y
-- credit_transactions) y sobre cupido_withdrawals.
-- ============================================================

-- 1. Jugar y ganar monedas reales (con tope diario anti-abuso).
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
  actor UUID := auth.uid();
  game_key TEXT := lower(btrim(COALESCE(_game, '')));
  plays_today INTEGER;
  reward INTEGER := 0;
  label TEXT;
  current_balance INTEGER;
  chance DOUBLE PRECISION;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;

  IF game_key NOT IN ('trivia', 'ruleta', 'raspa') THEN
    RAISE EXCEPTION 'UNKNOWN_GAME';
  END IF;

  -- One play is any ledger row tagged 'Juego:%' since UTC midnight.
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
    IF COALESCE((_payload->>'correct')::BOOLEAN, FALSE) THEN
      reward := 15;
    ELSE
      reward := 0;
    END IF;
  ELSIF game_key = 'ruleta' THEN
    label := 'Ruleta';
    reward := (ARRAY[5, 10, 15, 20, 30, 50])[1 + floor(random() * 6)::INTEGER];
  ELSE
    label := 'Raspa y gana';
    chance := random();
    reward := CASE
      WHEN chance < 0.10 THEN 100
      WHEN chance < 0.50 THEN 10
      ELSE 5
    END;
  END IF;

  INSERT INTO public.user_credits (user_id, balance)
  VALUES (actor, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT balance
    INTO current_balance
    FROM public.user_credits
   WHERE user_id = actor
   FOR UPDATE;

  -- Admin Supremo con balance = -1 (monedas infinitas): no se acredita
  -- nada pero la partida cuenta para el tope diario.
  IF current_balance = -1 THEN
    INSERT INTO public.credit_transactions (user_id, delta, reason)
    VALUES (actor, 0, 'Juego:' || label);
    RETURN 0;
  END IF;

  IF reward > 0 THEN
    UPDATE public.user_credits
       SET balance = balance + reward,
           updated_at = now()
     WHERE user_id = actor;
  END IF;

  INSERT INTO public.credit_transactions (user_id, delta, reason)
  VALUES (actor, reward, 'Juego:' || label);

  RETURN reward;
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_play_game(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_play_game(TEXT, JSONB) TO authenticated;

-- 2. Retiro instantáneo: garantiza procesamiento el mismo día para el
--    primer retiro del día. El resto del día sigue la cola FIFO normal
--    (additional_1_2_days) creada por cupido_request_withdrawal.
CREATE OR REPLACE FUNCTION public.cupido_request_instant_withdrawal(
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
  actor UUID := auth.uid();
  already_requested_today BOOLEAN;
  withdrawal_id UUID;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.cupido_withdrawals
     WHERE user_id = actor
       AND created_at >= date_trunc('day', now())
       AND created_at < date_trunc('day', now()) + INTERVAL '1 day'
  )
  INTO already_requested_today;

  IF already_requested_today THEN
    RAISE EXCEPTION 'INSTANT_DAILY_LIMIT_REACHED';
  END IF;

  SELECT public.cupido_request_withdrawal(_amount, _country_code, _method, _account_details)
    INTO withdrawal_id;

  RETURN withdrawal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_request_instant_withdrawal(NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_request_instant_withdrawal(NUMERIC, TEXT, TEXT, TEXT) TO authenticated;

-- 3. Transparencia: movimientos propios recientes + retiros pagados
--    anonimizados (cupido_withdrawals es privado por RLS, por eso se
--    expone solo a través de esta función SECURITY DEFINER).
CREATE OR REPLACE FUNCTION public.cupido_transparency_feed()
RETURNS TABLE (
  kind TEXT,
  amount NUMERIC,
  label TEXT,
  masked_user TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH mine AS (
    SELECT
      'credit'::TEXT AS kind,
      ct.delta::NUMERIC AS amount,
      ct.reason AS label,
      NULL::TEXT AS masked_user,
      ct.created_at
    FROM public.credit_transactions ct
    WHERE ct.user_id = auth.uid()
    ORDER BY ct.created_at DESC
    LIMIT 20
  ),
  paid AS (
    SELECT
      'withdrawal'::TEXT AS kind,
      (-w.amount)::NUMERIC AS amount,
      ('Retiro pagado · ' || COALESCE(w.method, 'método')) AS label,
      ('Usuario ' || substr(md5(w.user_id::TEXT), 1, 6)) AS masked_user,
      w.created_at
    FROM public.cupido_withdrawals w
    WHERE w.status IN ('paid', 'completed', 'approved')
    ORDER BY w.created_at DESC
    LIMIT 20
  )
  SELECT * FROM (
    SELECT * FROM mine
    UNION ALL
    SELECT * FROM paid
  ) feed
  ORDER BY feed.created_at DESC
  LIMIT 40;
$$;

REVOKE ALL ON FUNCTION public.cupido_transparency_feed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_transparency_feed() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
