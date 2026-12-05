-- ============================================================
-- CANONICAL migration (tracked in git): collaborator invoicing
-- Run in Supabase → SQL Editor (idempotent, can be re-run)
-- ============================================================
-- Context: the hardening (migracion-seguridad-rls.sql) left INSERT on
-- `facturas`/`pagos` as admin-only. The shop needs the collaborator to
-- invoice and collect when the owner is away. This file is the versioned
-- source of truth (the loose SQLs in docs/ are gitignored).
--
-- Rules:
-- - Collaborator: INSERT on facturas, pagos and detail + UPDATE on facturas
--   (to register the payment). NEVER delete, NEVER void.
-- - Void (pending or paid) and delete: admin only.
-- - Voiding paid invoices goes through the atomic RPC `anular_factura_atomica`
--   with a mandatory reason (below).
--
-- NOTE: does NOT touch the legacy RPC `crear_factura_directa` (the app does
-- not use it: it inserts directly into tables) nor `registrar_pago_atomico`.

-- ----------------------------------------------------------------
-- 1. INSERT on facturas: admin + collaborator (canonical, replaces
--    any previous loose version)
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "facturas_insert_admin_colaborador" ON public.facturas;

CREATE POLICY "facturas_insert_admin_colaborador"
  ON public.facturas FOR INSERT TO authenticated
  WITH CHECK (get_user_role() IN ('administrador', 'colaborador'));

-- ----------------------------------------------------------------
-- 2. UPDATE on facturas: admin + collaborator (payment updates the state)
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "facturas_update_admin_colaborador" ON public.facturas;

CREATE POLICY "facturas_update_admin_colaborador"
  ON public.facturas FOR UPDATE TO authenticated
  USING (get_user_role() IN ('administrador', 'colaborador'))
  WITH CHECK (get_user_role() IN ('administrador', 'colaborador'));

-- ----------------------------------------------------------------
-- 3. INSERT on pagos: admin + collaborator
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "pagos_insert_admin_colaborador" ON public.pagos;

CREATE POLICY "pagos_insert_admin_colaborador"
  ON public.pagos FOR INSERT TO authenticated
  WITH CHECK (get_user_role() IN ('administrador', 'colaborador'));

-- ----------------------------------------------------------------
-- 4. INSERT on detail (canonical; they already existed with this same scope)
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "factura_det_rep_insert_admin_colaborador" ON public.factura_detalle_repuestos;

CREATE POLICY "factura_det_rep_insert_admin_colaborador"
  ON public.factura_detalle_repuestos FOR INSERT TO authenticated
  WITH CHECK (get_user_role() IN ('administrador', 'colaborador'));

DROP POLICY IF EXISTS "factura_det_serv_insert_admin_colaborador" ON public.factura_detalle_servicios;

CREATE POLICY "factura_det_serv_insert_admin_colaborador"
  ON public.factura_detalle_servicios FOR INSERT TO authenticated
  WITH CHECK (get_user_role() IN ('administrador', 'colaborador'));

-- ==================================================================
-- 5. ATOMIC RPC: void a pending or paid invoice (admin only)
--    Everything happens in one transaction: reverse payments → return stock
--    (direct sale only) → mark as voided → audit row.
--    If anything fails, NOTHING is applied (automatic rollback).
-- ==================================================================
DROP FUNCTION IF EXISTS public.anular_factura_atomica(uuid);
DROP FUNCTION IF EXISTS public.anular_factura_atomica(uuid, text);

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
  -- Admin only (defense in depth: the TS code also enforces it)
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
  IF v_estado = 'pagada' AND (p_motivo IS NULL OR btrim(p_motivo) = '') THEN
    RAISE EXCEPTION 'Para anular una factura pagada indica el motivo';
  END IF;

  -- 1. Reverse associated payments (they only exist if it was paid)
  DELETE FROM public.pagos WHERE factura_id = p_factura_id;

  -- 2. Return stock ONLY for direct sales. Invoices from an order
  --    have factura_detalle_repuestos empty (stock was deducted in the
  --    order), so this INSERT does nothing in that case.
  INSERT INTO public.movimientos_inventario (repuesto_id, tipo, cantidad, motivo, usuario_id)
  SELECT repuesto_id, 'entrada', cantidad,
    'Devolución por anulación de factura', auth.uid()
  FROM public.factura_detalle_repuestos WHERE factura_id = p_factura_id;

  -- 3. Mark as voided (the row is kept: voiding does not delete)
  UPDATE public.facturas SET estado_pago = 'anulada' WHERE id = p_factura_id;

  -- 4. Explicit audit with reason and whether there was a payment reversal.
  --    NOTE: `registro_id` is NOT NULL in the real table (verified live),
  --    and `accion` may be restricted to insert/update/delete: that is why
  --    'update' is used and the detail (void, reversal, reason) travels in
  --    `datos_nuevos`.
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
      'operacion', CASE WHEN v_estado = 'pagada' THEN 'anular_pagada' ELSE 'anular' END,
      'pago_reversado', (v_estado = 'pagada'),
      'motivo', NULLIF(btrim(COALESCE(p_motivo, '')), '')
    )
  );

  RETURN jsonb_build_object('ok', true, 'pago_reversado', (v_estado = 'pagada'));
END;
$$;

-- ----------------------------------------------------------------
-- Verification (run after applying):
-- SELECT policyname FROM pg_policies
--  WHERE tablename IN ('facturas','pagos','factura_detalle_repuestos','factura_detalle_servicios')
--  ORDER BY tablename, policyname;
-- SELECT proname, pg_get_function_arguments(oid) FROM pg_proc
--  WHERE proname = 'anular_factura_atomica';
-- ----------------------------------------------------------------
