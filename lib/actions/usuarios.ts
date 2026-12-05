"use server";

import { z } from "zod";

import { requireRole } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { rateLimitAdmin } from "@/lib/rate-limit";

export interface UsuarioRow {
  id: string;
  email: string;
  nombre: string;
  rol: "administrador" | "colaborador";
  activo: boolean;
  creado_en: string | null;
}

const createUsuarioSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, { message: "Ingresa el correo." })
    .email({ message: "El correo no es válido." }),
  nombre: z
    .string()
    .trim()
    .min(2, { message: "Ingresa el nombre completo." })
    .max(100),
  rol: z.enum(["administrador", "colaborador"], {
    message: "Rol no válido.",
  }),
  password: z
    .string()
    .min(10, { message: "La contraseña debe tener al menos 10 caracteres." }),
});

export type CrearUsuarioState =
  | { ok?: boolean; message?: string; fieldErrors?: Record<string, string[]> }
  | undefined;

/**
 * Creates a user: first in Supabase Auth (so they can sign in)
 * and then in `public.usuarios` (role + name). Admin only.
 */
export async function crearUsuario(
  _prev: CrearUsuarioState,
  formData: FormData,
): Promise<CrearUsuarioState> {
  const user = await requireRole("administrador");

  if (!(await rateLimitAdmin(user.id))) {
    return { message: "Demasiadas peticiones. Espera unos minutos e intenta de nuevo." };
  }

  const parsed = createUsuarioSchema.safeParse({
    email: formData.get("email"),
    nombre: formData.get("nombre"),
    rol: formData.get("rol"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }

  const admin = createAdminClient();

  // 1. Create in Supabase Auth (confirmed so they can log in directly).
  const { data: authUser, error: authError } = await admin.auth.admin.createUser(
    {
      email: parsed.data.email,
      password: parsed.data.password,
      email_confirm: true,
    },
  );
  if (authError) {
    if (authError.message.includes("already been registered")) {
      return { message: "Ese correo ya está registrado en el sistema." };
    }
    return { message: "No se pudo crear el usuario. Intenta de nuevo." };
  }
  if (!authUser.user) {
    return { message: "No se pudo crear el usuario. Intenta de nuevo." };
  }

  // 2. Register in public.usuarios with their role.
  const { error: dbError } = await admin.from("usuarios").insert({
    id: authUser.user.id,
    email: parsed.data.email,
    nombre: parsed.data.nombre,
    rol: parsed.data.rol,
    activo: true,
  });
  if (dbError) {
    // Revert the auth user to avoid orphaned data.
    await admin.auth.admin.deleteUser(authUser.user.id);
    return { message: "No se pudo guardar el usuario. Intenta de nuevo." };
  }

  // 3. Automatically create their employee record so they can
  //    work as a mechanic from day one (no manual SQL):
  //    - collaborator → 30% (their earnings per job)
  //    - administrator/owner → 100% (everything they charge stays in the workshop;
  //      the `duenoId` logic in profits already excludes their commission from cost)
  //    NOTE: supabase-js does NOT throw on insert: it returns { error }.
  //    That is why `error` is checked explicitly instead of try/catch.
  let advertenciaEmpleado: string | undefined;
  if (authUser.user?.id) {
    const porcentajeInicial = parsed.data.rol === "administrador" ? 100 : 30;
    const { error: empError } = await admin.from("empleados").insert({
      usuario_id: authUser.user.id,
      nombre: parsed.data.nombre,
      telefono: null,
      porcentaje_comision: porcentajeInicial,
      activo: true,
      es_dueno: parsed.data.rol === "administrador",
    });
    if (empError) {
      // The user is not reverted: the employee can be linked
      // manually later. But a warning is shown so it does not go unnoticed.
      console.error("No se pudo crear el empleado automático:", empError.message);
      advertenciaEmpleado =
        " El empleado no se creó automáticamente; vincúlalo manualmente en Empleados.";
    }
  }

  return {
    ok: true,
    message: `Usuario ${parsed.data.nombre} creado correctamente.${advertenciaEmpleado ?? ""}`,
  };
}

/** Lists the system users (admin only). */
export async function listUsuarios(): Promise<UsuarioRow[]> {
  await requireRole("administrador");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("usuarios")
    .select("id, email, nombre, rol, activo, creado_en")
    .order("nombre");
  if (error) return [];
  return (data ?? []) as unknown as UsuarioRow[];
}

/** Counts ACTIVE administrators (service role). */
async function contarAdminsActivos(admin: ReturnType<typeof createAdminClient>): Promise<number> {
  const { count } = await admin
    .from("usuarios")
    .select("id", { count: "exact", head: true })
    .eq("rol", "administrador")
    .eq("activo", true);
  return count ?? 0;
}

/**
 * Activates or deactivates a user (admin only).
 * Protection: the LAST active administrator cannot be deactivated.
 */
export async function toggleUsuarioActivo(
  id: string,
  activo: boolean,
): Promise<{ ok: boolean; error?: string }> {
  await requireRole("administrador");
  const admin = createAdminClient();

  // If disabling, verify it is not the last active admin.
  if (!activo) {
    const { data: target } = await admin
      .from("usuarios")
      .select("rol")
      .eq("id", id)
      .maybeSingle();
    if (target?.rol === "administrador") {
      const adminsActivos = await contarAdminsActivos(admin);
      if (adminsActivos <= 1) {
        return {
          ok: false,
          error:
            "No se puede desactivar al último administrador activo. Debe haber al menos un administrador en el sistema.",
        };
      }
    }
  }

  const { error } = await admin.from("usuarios").update({ activo }).eq("id", id);
  if (error) {
    return { ok: false, error: "No se pudo actualizar el usuario." };
  }
  return { ok: true };
}

/**
 * Changes a user's role (admin only).
 * Protection: the LAST active administrator cannot be demoted.
 */
export async function cambiarRolUsuario(
  id: string,
  rol: "administrador" | "colaborador",
): Promise<{ ok: boolean; error?: string }> {
  await requireRole("administrador");
  const admin = createAdminClient();

  // If removing the admin role, verify it is not the last one.
  if (rol === "colaborador") {
    const { data: target } = await admin
      .from("usuarios")
      .select("rol")
      .eq("id", id)
      .maybeSingle();
    if (target?.rol === "administrador") {
      const adminsActivos = await contarAdminsActivos(admin);
      if (adminsActivos <= 1) {
        return {
          ok: false,
          error:
            "No se puede quitar el rol de administrador al último administrador activo. Debe haber al menos un administrador en el sistema.",
        };
      }
    }
  }

  const { error } = await admin.from("usuarios").update({ rol }).eq("id", id);
  if (error) {
    return { ok: false, error: "No se pudo actualizar el rol." };
  }
  return { ok: true };
}