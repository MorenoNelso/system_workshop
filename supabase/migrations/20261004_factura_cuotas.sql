-- ============================================================
-- Installment credit: intermediate state + reason on void with payments
-- Run in Supabase → SQL Editor (idempotent)
-- ============================================================
-- The shop offers credit: a payment may cover only part of the total.
-- New state `cuotas` (= "En cuotas" in the UI). No minimum per
-- installment (agreed verbally); the system only blocks overpayment and $0.
--
-- 1. Widen the CHECK on estado_pago (the real constraint name varies;
--    it is detected and replaced dynamically).

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.facturas'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%estado_pago%'
  LOOP
    EXECUTE format('ALTER TABLE public.facturas DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

ALTER TABLE public.facturas
  ADD CONSTRAINT facturas_estado_pago_check
  CHECK (estado_pago IN ('pendiente', 'cuotas', 'pagada', 'anulada'));

-- 2. Voiding: reason also required for cuotas (money has already moved).
--    Replaces the previous version (same signature, updated body).
CREATE OR REPLACE FUNCTION public.anular_factura_atomica(
  p_factura_id uuid,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_estado text;
  v_numero integer;
  v_total numeric;
BEGIN
  IF public.get_user_role() != 'administrador' THEN
    RAISE EXCEPTION 'Solo el administrador puede anular facturas';
  END IF;

  SELECT estado_pago, numero_consecutivo, total
    INTO v_estado, v_numero, v_total
    FROM public.facturas WHERE id = p_factura_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La factura no existe';
  END IF;
  IF v_estado = 'anulada' THEN
    RAISE EXCEPTION 'La factura ya está anulada';
  END IF;
  IF v_estado IN ('pagada', 'cuotas') AND (p_motivo IS NULL OR btrim(p_motivo) = '') THEN
    RAISE EXCEPTION 'Para anular una factura con cobros indica el motivo';
  END IF;

  -- 1. Reverse ALL associated payments (one or several installments)
  DELETE FROM public.pagos WHERE factura_id = p_factura_id;

  -- 2. Return stock ONLY for direct sales (empty detail in orders:
  --    there stock was deducted in the order, so no double return).
  INSERT INTO public.movimientos_inventario (repuesto_id, tipo, cantidad, motivo, usuario_id)
  SELECT repuesto_id, 'entrada', cantidad,
    'Devolución por anulación de factura', auth.uid()
  FROM public.factura_detalle_repuestos WHERE factura_id = p_factura_id;

  -- 3. Mark as voided (the row is kept: voiding does not delete)
  UPDATE public.facturas SET estado_pago = 'anulada' WHERE id = p_factura_id;

  -- 4. Explicit audit (registro_id is NOT NULL in the real table;
  --    accion 'update' because of the table's CHECK).
  INSERT INTO public.logs_auditoria (usuario_id, tabla_afectada, registro_id, accion, datos_anteriores, datos_nuevos)
  VALUES (
    auth.uid(),
    'facturas',
    p_factura_id,
    'update',
    jsonb_build_object('factura_id', p_factura_id, 'estado_pago', v_estado),
    jsonb_build_object(
      'factura_id', p_factura_id,
      'numero_consecutivo', v_numero,
      'total', v_total,
      'estado_pago', 'anulada',
      'operacion', CASE WHEN v_estado IN ('pagada', 'cuotas') THEN 'anular_pagada' ELSE 'anular' END,
      'pago_reversado', (v_estado IN ('pagada', 'cuotas')),
      'motivo', NULLIF(btrim(COALESCE(p_motivo, '')), '')
    )
  );

  RETURN jsonb_build_object('ok', true, 'pago_reversado', (v_estado IN ('pagada', 'cuotas')));
END;
$$;

-- ----------------------------------------------------------------
-- Verification:
-- SELECT conname FROM pg_constraint WHERE conrelid = 'public.facturas'::regclass AND contype = 'c';
-- facturas_estado_pago_check should appear with IN ('pendiente','cuotas','pagada','anulada').
-- ----------------------------------------------------------------
