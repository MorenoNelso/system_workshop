-- Add es_dueno flag to empleados table for owner commission exclusion
ALTER TABLE public.empleados ADD COLUMN IF NOT EXISTS es_dueno boolean DEFAULT false;

-- Mark the employee record linked to an active administrator as owner
UPDATE public.empleados SET es_dueno = true
WHERE usuario_id IN (
  SELECT id FROM public.usuarios WHERE rol = 'administrador' AND activo = true
);
