BEGIN;

-- ============================================================
-- Cupido Leudy — Postback de BitLabs (Encuestas & Ofertas).
--
-- BitLabs llama a GET /api/postback/bitlabs con uid, val (monedas), tx, raw
-- (USD) y hash. El servidor (server.js) verifica el HMAC-SHA1 con el
-- Server-to-Server Key y luego invoca esta función. La función:
--   * valida el secreto compartido comparando su SHA-256 (la tabla no guarda
--     la clave en claro; solo este hash), para que nadie con la anon key
--     pueda acreditarse monedas llamando a la RPC directamente;
--   * acredita monedas + saldo retirable en la misma transacción vía
--     public.cupido_credit_earnings (user_credits.balance,
--     cupido_balances.balance en USD, profiles.credits y credit_transactions);
--   * es idempotente por tx: usa source_key = 'bitlabs:<tx>' en
--     cupido_earnings_credit_log, así los reintentos de BitLabs no duplican.
-- ============================================================

CREATE OR REPLACE FUNCTION public.cupido_credit_bitlabs_postback(
  _user_id UUID,
  _coins INTEGER,
  _transaction_id TEXT,
  _payout NUMERIC DEFAULT 0,
  _campaign_name TEXT DEFAULT NULL,
  _secret TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- sha256('nf4DlZSlJuy3ycGAJCMHCvMV8HjJgr8Z')
  c_secret_sha256 CONSTANT TEXT := '14adcd64ea38236361ee302a92515c6be66875f306358ba22f79f3e2ada96a45';
  v_reason TEXT := 'BitLabs: Encuestas & Ofertas';
  v_tx TEXT := NULLIF(btrim(COALESCE(_transaction_id, '')), '');
  v_coins INTEGER := GREATEST(COALESCE(_coins, 0), 0);
  v_campaign TEXT := NULLIF(btrim(COALESCE(_campaign_name, '')), '');
BEGIN
  IF encode(sha256(convert_to(COALESCE(_secret, ''), 'UTF8')), 'hex') <> c_secret_sha256 THEN
    RAISE EXCEPTION 'INVALID_SECRET';
  END IF;
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'USER_REQUIRED';
  END IF;
  IF v_tx IS NULL THEN
    RAISE EXCEPTION 'TRANSACTION_REQUIRED';
  END IF;

  -- UID desconocido: no reintentar para siempre, pero no acreditar nada.
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id) THEN
    RETURN jsonb_build_object('awarded', 0, 'duplicate', false, 'reason', 'PROFILE_NOT_FOUND');
  END IF;

  IF v_coins <= 0 THEN
    RETURN jsonb_build_object('awarded', 0, 'duplicate', false, 'reason', 'ZERO_COINS');
  END IF;

  IF v_campaign IS NOT NULL THEN
    v_reason := v_reason || ' · ' || v_campaign;
  END IF;

  RETURN public.cupido_credit_earnings(
    _user_id,
    v_coins,
    v_reason,
    'bitlabs:' || v_tx
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_credit_bitlabs_postback(UUID, INTEGER, TEXT, NUMERIC, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cupido_credit_bitlabs_postback(UUID, INTEGER, TEXT, NUMERIC, TEXT, TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
