BEGIN;

-- ============================================================
-- Cupido Leudy — Retiro mínimo US$1.20 (15,000 monedas)
--
-- El cliente ya exige US$1.20 (MIN_WITHDRAWAL / GRAN_LIGA_MIN_WITHDRAWAL),
-- pero las funciones RPC de retiro seguían aceptando desde US$0.01.
-- Aquí se alinean a nivel de base de datos:
--
--   1) cupido_request_withdrawal       → mínimo US$1.20
--   2) cupido_request_creator_withdrawal → mínimo US$1.20
--   3) Se elimina el trigger del retiro de prueba US$0.01 (ya no existe
--      ese flujo en la app y quedaba como código muerto).
--
-- Se conserva el código de error 'MINIMUM_WITHDRAWAL_USD_0_01' porque el
-- frontend lo usa para mostrar "El monto mínimo de retiro es US$1.20.".
-- ============================================================

-- 1. Retiro de la Billetera 1 (jugador) -------------------------
CREATE OR REPLACE FUNCTION public.cupido_request_withdrawal(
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
  IF _amount IS NULL OR _amount::TEXT = 'NaN' OR _amount < 1.20 THEN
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
    FROM public.cupido_balances
   WHERE user_id = current_id
   FOR UPDATE;
  IF COALESCE(available, 0) < _amount THEN
    RAISE EXCEPTION 'INSUFFICIENT_WITHDRAWABLE_BALANCE';
  END IF;

  UPDATE public.cupido_balances
     SET balance = balance - _amount,
         updated_at = now()
   WHERE user_id = current_id;

  INSERT INTO public.cupido_withdrawals
    (user_id, amount, country_code, method, account_details, status,
     daily_request_number, delivery_priority)
  VALUES
    (current_id, _amount, upper(btrim(_country_code)), btrim(_method), destination, 'pending',
     new_request_number, new_priority)
  RETURNING id INTO withdrawal_id;

  RETURN withdrawal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_request_withdrawal(NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_request_withdrawal(NUMERIC, TEXT, TEXT, TEXT) TO authenticated;

-- 2. Retiro de la Billetera Creador -----------------------------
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
  IF _amount IS NULL OR _amount::TEXT = 'NaN' OR _amount < 1.20 THEN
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

-- 3. Retiro de prueba US$0.01 eliminado en la app ----------------
--    El trigger solo impedía un segundo retiro <= US$0.01; como el
--    mínimo ahora es US$1.20 nunca puede dispararse. Se elimina.
DROP TRIGGER IF EXISTS cupido_enforce_single_test_withdrawal ON public.cupido_withdrawals;
DROP FUNCTION IF EXISTS public.cupido_enforce_single_test_withdrawal();

NOTIFY pgrst, 'reload schema';
COMMIT;
