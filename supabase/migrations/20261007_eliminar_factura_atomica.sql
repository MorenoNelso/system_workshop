-- Atomic invoice deletion: restores direct-sale stock and removes the
-- related rows in a single transaction, so a partial failure cannot leave
-- the stock restored while the invoice still exists.
--
-- Only direct-sale invoices store rows in factura_detalle_repuestos; order
-- invoices discount stock through the order, so this returns exactly what
-- was taken.

CREATE OR REPLACE FUNCTION public.eliminar_factura_atomica(p_factura_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_estado text;
BEGIN
  IF public.get_user_role() IS DISTINCT FROM 'administrador' THEN
    RAISE EXCEPTION 'Solo el administrador puede eliminar facturas';
  END IF;

  SELECT estado_pago
    INTO v_estado
    FROM public.facturas
   WHERE id = p_factura_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La factura no existe';
  END IF;

  IF v_estado = 'pagada' THEN
    RAISE EXCEPTION 'No se puede eliminar una factura pagada. Anúlala primero para reversar el inventario.';
  END IF;

  INSERT INTO public.movimientos_inventario (repuesto_id, tipo, cantidad, motivo, usuario_id)
  SELECT repuesto_id, 'entrada', cantidad,
    'Devolución por eliminación de factura', auth.uid()
  FROM public.factura_detalle_repuestos
  WHERE factura_id = p_factura_id;

  DELETE FROM public.pagos WHERE factura_id = p_factura_id;
  DELETE FROM public.factura_detalle_repuestos WHERE factura_id = p_factura_id;
  DELETE FROM public.factura_detalle_servicios WHERE factura_id = p_factura_id;
  DELETE FROM public.facturas WHERE id = p_factura_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;
