-- ============================================================
-- CUPIDO LEUDY - SQL UNIFICADO (ejecutar una sola vez en Supabase)
-- Incluye: 20270103 + 20270104 + 20270105
-- Orden obligatorio. Idempotente donde aplica.
-- ============================================================

-- >>> INICIO 20270103000000_cupido_tiered_withdrawals_admin_audit.sql >>>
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

-- <<< FIN 20270103000000_cupido_tiered_withdrawals_admin_audit.sql <<<

-- >>> INICIO 20270104000000_cupido_real_withdrawable_rewards.sql >>>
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

-- <<< FIN 20270104000000_cupido_real_withdrawable_rewards.sql <<<

-- >>> INICIO 20270105000000_cupido_two_wallets_dice_branding.sql >>>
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

-- <<< FIN 20270105000000_cupido_two_wallets_dice_branding.sql <<<

