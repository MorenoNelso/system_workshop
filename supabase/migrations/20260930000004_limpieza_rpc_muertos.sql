-- ============================================================
-- Migration: remove dead RPCs (never called by the app)
-- Run in Supabase → SQL Editor (idempotent, can be re-run)
-- ============================================================
-- Verified by grep in lib/, app/ and components/: the only billing RPC
-- call in use is `anular_factura_atomica(uuid, text)`.
-- These three functions were left over from old migrations and only get in
-- the way of future reviews. Do NOT touch anular_factura_atomica(uuid, text).
--
-- Signatures taken from docs/migracion-seguridad-rls.sql (gitignored).

DROP FUNCTION IF EXISTS public.crear_factura_directa(uuid, uuid, numeric, numeric, jsonb, jsonb, uuid);
DROP FUNCTION IF EXISTS public.registrar_pago_atomico(uuid, numeric, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.eliminar_factura_atomica(uuid);

-- Verification (should return a single row: anular_factura_atomica/2 args):
-- SELECT proname, pg_get_function_arguments(oid) FROM pg_proc
--  WHERE proname LIKE '%factura%' OR proname LIKE '%pago_atomico%';
