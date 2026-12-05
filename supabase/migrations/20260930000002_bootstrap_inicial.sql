-- ============================================================
-- INITIAL BOOTSTRAP (fresh deploy / empty DB)
-- Run in Supabase → SQL Editor, ONCE per new project
-- (idempotent: can be re-run without duplicating)
-- ============================================================
-- Without this the dashboard crashes (`monedas[0]` empty) and nobody can
-- log in (no admin exists). Suggested order on a fresh deploy:
--   1. This file (monedas + configuration)
--   2. docs/schema-inicial + triggers + RLS (if the project starts from zero)
--   3. Create the `logos` bucket in Storage (public, for the shop logos)
--   4. Create the first user in Auth → Dashboard → Authentication → Users
--   5. FIRST ADMIN step (below) with the UUID from step 4
--   6. Go to /tasas and register the current rates (manual, never auto)
--
-- Fixed UUIDs so future seeds/scripts reference stable monedas.

-- ---- 1. Base monedas ----
INSERT INTO public.monedas (id, codigo, nombre, simbolo) VALUES
  ('10000000-0000-4000-8000-000000000001', 'COP', 'Peso Colombiano', '$'),
  ('10000000-0000-4000-8000-000000000002', 'USD', 'Dólar Estadounidense', '$'),
  ('10000000-0000-4000-8000-000000000003', 'VES', 'Bolívar Venezolano', 'Bs')
ON CONFLICT (codigo) DO NOTHING;

-- ---- 2. Shop configuration ----
INSERT INTO public.configuracion_sistema (nombre_taller)
SELECT 'Pacho Motos'
WHERE NOT EXISTS (SELECT 1 FROM public.configuracion_sistema);

-- ---- 3. FIRST ADMIN (uncomment and replace) ----
-- 3a. Create the user in the Dashboard: Authentication → Users → Add user
--     (real shop email + password of at least 10 characters).
-- 3b. Copy its UUID (UID column) and paste it below in <ADMIN_UUID> (2 times).
-- 3c. Run only this block.
--
-- INSERT INTO public.usuarios (id, email, nombre, rol, activo)
-- VALUES ('<ADMIN_UUID>', 'taller@tudominio.com', 'Dueño', 'administrador', true)
-- ON CONFLICT (id) DO NOTHING;
--
-- INSERT INTO public.empleados (usuario_id, nombre, porcentaje_comision, activo)
-- SELECT '<ADMIN_UUID>', 'Dueño', 100, true
-- WHERE NOT EXISTS (SELECT 1 FROM public.empleados WHERE usuario_id = '<ADMIN_UUID>');

-- ---- Verification ----
-- SELECT codigo FROM public.monedas ORDER BY codigo;  -- COP, USD, VES
-- SELECT nombre_taller FROM public.configuracion_sistema;
-- SELECT email, rol FROM public.usuarios WHERE rol = 'administrador';
