-- ============================================================
-- An order can have only ONE ACTIVE invoice; voided ones free it up.
-- Run in Supabase → SQL Editor (idempotent)
-- ============================================================
-- Before: idx_facturas_orden_unica prevented invoicing a voided order
-- again (re-invoicing after fixing errors was impossible).
-- Now: uniqueness applies only to non-voided invoices. Direct sales
-- (orden_id NULL) still do not collide.
--
-- Requires: the code filters by state (ordenYaTieneFactura ignores
-- 'anulada' and listOrdenesFacturables requests estado_pago).

DROP INDEX IF EXISTS public.idx_facturas_orden_unica;

CREATE UNIQUE INDEX IF NOT EXISTS idx_facturas_orden_activa
  ON public.facturas (orden_id)
  WHERE orden_id IS NOT NULL AND estado_pago <> 'anulada';

-- Verification:
-- SELECT indexname, indexdef FROM pg_indexes
--  WHERE tablename = 'facturas' AND indexname LIKE 'idx_facturas_orden%';
-- Only idx_facturas_orden_activa should appear with WHERE ... <> 'anulada'.
