-- Add es_dueno flag to empleados table for owner commission exclusion
ALTER TABLE public.empleados ADD COLUMN es_dueno boolean DEFAULT false;

-- Set the admin's employee record as the owner (es_dueno = true)
-- This assumes there's exactly one administrator with an employee record
UPDATE public.empleados SET es_dueno = true
WHERE usuario_id IN (
  SELECT id FROM public.usuarios WHERE rol = 'administrador' AND activo = true
);