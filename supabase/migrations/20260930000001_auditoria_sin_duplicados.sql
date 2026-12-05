-- ============================================================
-- Audit without duplicates: remove old triggers on facturas/pagos
-- Run in Supabase → SQL Editor (idempotent)
-- ============================================================
-- Cause: on facturas and pagos TWO triggers fired per event —
-- the old trg_audit_facturas/pagos (funciones-triggers-taller-motos)
-- plus the new audit_facturas/pagos (migracion-seguridad-rls).
-- Each INSERT/UPDATE/DELETE wrote 2 nearly identical rows.
--
-- The new ones (audit_*) are kept, and ALL of those for repuestos, tasas and
-- empleados (those have no replacement and must keep being audited).
-- Historical duplicate rows are left in place (history is not deleted).

DROP TRIGGER IF EXISTS trg_audit_facturas ON public.facturas;
DROP TRIGGER IF EXISTS trg_audit_pagos ON public.pagos;

-- Verification: there should be 1 audit trigger per table.
-- SELECT tgname FROM pg_trigger
--  WHERE tgrelid IN ('public.facturas'::regclass, 'public.pagos'::regclass)
--    AND NOT tgisinternal ORDER BY tgname;
-- Expected: audit_facturas, audit_pagos (and NOTHING with the trg_audit_ prefix).
