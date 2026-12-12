BEGIN;

-- ============================================================
-- Cupido Leudy — Recompensas reales y saldo retirable unificado.
--
-- Cada moneda ganada (premio diario, juegos, Monetag y ofertas)
-- se acredita al ledger de monedas y, en la misma transacción, al
-- saldo retirable en dólares. 125 monedas = US$0.01.
-- Se sube la precisión a 6 decimales para no redondear a cero.
-- ============================================================

ALTER TABLE public.cupido_balances
  ALTER COLUMN balance TYPE NUMERIC(20,6) USING balance::NUMERIC(20,6);

ALTER TABLE public.profiles
  ALTER COLUMN withdrawable_balance TYPE NUMERIC(20,6) USING withdrawable_balance::NUMERIC(20,6);

-- Idempotencia del crédito: una misma fuente externa (oferta/postback)
-- no puede acreditar dos veces.
CREATE TABLE IF NOT EXISTS public.cupido_earnings_credit_log (
  source_key TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  coins INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.cupido_earnings_credit_log FROM PUBLIC, anon, authenticated;

-- Helper único: monedas + dólares retirables en una sola transacción.
CREATE OR REPLACE FUNCTION public.cupido_credit_earnings(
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
  v_now TIMESTAMPTZ := clock_timestamp();
  v_coins INTEGER := GREATEST(COALESCE(_coins, 0), 0);
  v_reason TEXT := NULLIF(btrim(COALESCE(_reason, '')), '');
  v_usd NUMERIC(20,6) := ROUND(GREATEST(COALESCE(_coins, 0), 0)::NUMERIC / 12500.0, 6);
  v_balance INTEGER;
  v_withdrawable NUMERIC(20,6);
  v_inserted INTEGER;
  v_result JSONB;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'USER_REQUIRED';
  END IF;

  IF v_reason IS NULL THEN
    v_reason := 'Recompensa Cupido Leudy';
  END IF;

  IF _source_key IS NOT NULL THEN
    INSERT INTO public.cupido_earnings_credit_log (source_key, user_id, coins)
    VALUES (_source_key, _user_id, v_coins)
    ON CONFLICT (source_key) DO NOTHING;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    IF v_inserted = 0 THEN
      SELECT COALESCE(c.balance, 0) INTO v_balance
        FROM public.user_credits AS c WHERE c.user_id = _user_id;
      SELECT COALESCE(b.balance, 0) INTO v_withdrawable
        FROM public.cupido_balances AS b WHERE b.user_id = _user_id;
      RETURN jsonb_build_object(
        'awarded', 0,
        'balance', COALESCE(v_balance, 0),
        'withdrawable', COALESCE(v_withdrawable, 0),
        'duplicate', true
      );
    END IF;
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  INSERT INTO public.user_credits (user_id, balance, daily_reset_at, updated_at)
  VALUES (_user_id, 0, v_now, v_now)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT balance INTO v_balance
    FROM public.user_credits
   WHERE user_id = _user_id
   FOR UPDATE;

  IF v_balance = -1 THEN
    -- Admin Supremo con monedas infinitas: la recompensa cuenta pero no suma.
    INSERT INTO public.credit_transactions (user_id, delta, reason)
    VALUES (_user_id, 0, v_reason);
    SELECT COALESCE(b.balance, 0) INTO v_withdrawable
      FROM public.cupido_balances AS b WHERE b.user_id = _user_id;
    RETURN jsonb_build_object(
      'awarded', 0,
      'balance', -1,
      'withdrawable', COALESCE(v_withdrawable, 0),
      'infinite', true
    );
  END IF;

  v_balance := COALESCE(v_balance, 0) + v_coins;
  UPDATE public.user_credits
     SET balance = v_balance,
         updated_at = v_now
   WHERE user_id = _user_id;

  UPDATE public.profiles
     SET credits = v_balance,
         credits_balance = v_balance,
         updated_at = v_now
   WHERE id = _user_id;

  IF v_usd > 0 THEN
    INSERT INTO public.cupido_balances (user_id, balance, updated_at)
    VALUES (_user_id, 0, v_now)
    ON CONFLICT (user_id) DO NOTHING;

    UPDATE public.cupido_balances
       SET balance = balance + v_usd,
           updated_at = v_now
     WHERE user_id = _user_id
     RETURNING balance INTO v_withdrawable;
  ELSE
    SELECT COALESCE(b.balance, 0) INTO v_withdrawable
      FROM public.cupido_balances AS b WHERE b.user_id = _user_id;
  END IF;

  INSERT INTO public.credit_transactions (user_id, delta, reason)
  VALUES (_user_id, v_coins, v_reason);

  v_result := jsonb_build_object(
    'awarded', v_coins,
    'balance', v_balance,
    'withdrawable', COALESCE(v_withdrawable, 0),
    'usd', v_usd
  );
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_credit_earnings(UUID, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cupido_credit_earnings(UUID, INTEGER, TEXT, TEXT) TO service_role;

-- Premio diario: misma regla de 24h estrictas / reinicio a las 48h,
-- pero ahora también suma al saldo retirable.
CREATE OR REPLACE FUNCTION public.cupido_claim_daily_reward()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_streak INTEGER;
  v_last_claim TIMESTAMPTZ;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_day INTEGER;
  v_amount INTEGER;
  v_result JSONB;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT p.daily_streak, p.last_daily_claim
    INTO v_streak, v_last_claim
    FROM public.profiles AS p
   WHERE p.id = v_user
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF v_last_claim IS NOT NULL AND v_now < v_last_claim + interval '24 hours' THEN
    RAISE EXCEPTION 'DAILY_REWARD_ALREADY_CLAIMED';
  END IF;

  IF v_last_claim IS NULL OR v_now >= v_last_claim + interval '48 hours' THEN
    v_day := 1;
  ELSE
    v_day := mod(greatest(coalesce(v_streak, 0), 0), 5) + 1;
  END IF;
  v_amount := CASE v_day WHEN 1 THEN 10 WHEN 2 THEN 20 WHEN 3 THEN 30 WHEN 4 THEN 40 ELSE 100 END;

  INSERT INTO public.cupido_reward_claims (user_id, reward_type, claim_key)
  VALUES (v_user, 'daily-' || v_day::text, to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD'))
  ON CONFLICT (user_id, reward_type, claim_key) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DAILY_REWARD_ALREADY_CLAIMED';
  END IF;

  v_result := public.cupido_credit_earnings(
    v_user,
    v_amount,
    'Premio diario Cupido Leudy · día ' || v_day::text,
    NULL
  );

  UPDATE public.profiles
     SET daily_streak = v_day,
         last_daily_claim = v_now,
         updated_at = v_now
   WHERE id = v_user;

  RETURN jsonb_build_object(
    'day', v_day,
    'streak', v_day,
    'awarded', v_amount,
    'balance', (v_result->>'balance')::INTEGER,
    'withdrawable', (v_result->>'withdrawable')::NUMERIC
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_claim_daily_reward() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_claim_daily_reward() TO authenticated, service_role;

-- Reclamo de juego/Monetag enviado desde el cliente: valida rango y tope diario.
DROP FUNCTION IF EXISTS public.cupido_claim_game_reward(TEXT, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.cupido_claim_game_reward(
  _game_type TEXT,
  _coins INTEGER,
  _label TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor UUID := auth.uid();
  game_key TEXT := lower(btrim(COALESCE(_game_type, '')));
  reward INTEGER := COALESCE(_coins, 0);
  label TEXT := NULLIF(btrim(COALESCE(_label, '')), '');
  plays_today INTEGER;
  v_result JSONB;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;
  IF game_key = '' THEN
    RAISE EXCEPTION 'UNKNOWN_GAME';
  END IF;
  IF reward < 1 OR reward > 500 THEN
    RAISE EXCEPTION 'INVALID_REWARD';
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

  IF label IS NULL THEN
    label := initcap(game_key);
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

REVOKE ALL ON FUNCTION public.cupido_claim_game_reward(TEXT, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_claim_game_reward(TEXT, INTEGER, TEXT) TO authenticated;

-- Juego completo (cofre y dado incluidos) con el mismo tope diario.
DROP FUNCTION IF EXISTS public.cupido_play_game_plus(TEXT, JSONB);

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
    reward := (ARRAY[5, 15, 25, 50])[1 + floor(random() * 4)::INTEGER];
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

-- Compatibilidad con la firma antigua que devolvía solo las monedas.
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

-- Oferta externa (offerwall): al insertarse una fila con monedas, acredita
-- una sola vez (idempotente por id de la fila). Si la tabla no existe o no
-- tiene las columnas esperadas, no se instala el trigger.
CREATE OR REPLACE FUNCTION public.cupido_offerwall_credit_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.user_id IS NULL OR COALESCE(NEW.coins, 0) <= 0 THEN
    RETURN NEW;
  END IF;
  PERFORM public.cupido_credit_earnings(
    NEW.user_id,
    NEW.coins::INTEGER,
    'Oferta completada · Cupido Leudy',
    'offerwall:' || NEW.id::TEXT
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_offerwall_credit_trigger() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'offerwall_completions'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'offerwall_completions'
       AND column_name = 'id'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'offerwall_completions'
       AND column_name = 'user_id' AND data_type = 'uuid'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'offerwall_completions'
       AND column_name = 'coins'
       AND data_type IN ('smallint', 'integer', 'bigint', 'numeric', 'double precision', 'real')
  ) THEN
    EXECUTE 'DROP TRIGGER IF EXISTS cupido_offerwall_credit ON public.offerwall_completions';
    EXECUTE 'CREATE TRIGGER cupido_offerwall_credit
      AFTER INSERT ON public.offerwall_completions
      FOR EACH ROW
      WHEN (NEW.coins IS NOT NULL AND NEW.coins > 0)
      EXECUTE FUNCTION public.cupido_offerwall_credit_trigger()';
  END IF;
END;
$$;

-- Realtime para que los niveles se desbloqueen sin recargar la página.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH table_name IN ARRAY ARRAY['profiles', 'user_credits', 'cupido_balances']
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
         WHERE pubname = 'supabase_realtime'
           AND schemaname = 'public'
           AND tablename = table_name
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', table_name);
      END IF;
    END LOOP;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
