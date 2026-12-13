BEGIN;

-- ============================================================
-- Cupido Leudy — El retiro "instantáneo" deja de bloquear
--
-- Antes: cupido_request_instant_withdrawal lanzaba
-- INSTANT_DAILY_LIMIT_REACHED en cuanto el usuario ya tenía un
-- retiro ese día, aunque el sistema ya sabe encolarlo
-- (additional_1_2_days). Con el botón grande y las tarjetas de
-- nivel pidiendo modo instantáneo, el segundo retiro del día
-- fallaba con error.
--
-- Ahora: el retiro instantáneo es "mejor esfuerzo". Delega siempre
-- en cupido_request_withdrawal, que asigna same_day a la primera
-- solicitud del día y additional_1_2_days a las siguientes. Nunca
-- se pierde un retiro por haber usado el cupo del día.
-- ============================================================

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
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;

  -- Sin bloqueo por cupo diario: la prioridad la decide
  -- cupido_request_withdrawal (same_day para la primera solicitud
  -- del día, additional_1_2_days para las demás).
  RETURN public.cupido_request_withdrawal(_amount, _country_code, _method, _account_details);
END;
$$;

REVOKE ALL ON FUNCTION public.cupido_request_instant_withdrawal(NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupido_request_instant_withdrawal(NUMERIC, TEXT, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
