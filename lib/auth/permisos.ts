import { getCurrentUser } from "@/lib/auth/session";

/**
 * Checks whether the current user can delete records in a module.
 * Only the administrator can delete records.
 *
 * @param modulo Module name (e.g. "clientes", "motos", "ordenes")
 * @returns true if allowed, false otherwise
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function puedeEliminar(_modulo: string): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user) return false;
  return user.rol === "administrador";
}

/**
 * Throws if the user lacks permission to delete in a module.
 * Use in server actions before performing the deletion.
 */
export async function requireEliminar(modulo: string): Promise<void> {
  const allowed = await puedeEliminar(modulo);
  if (!allowed) {
    throw new Error(
      "No tienes permiso para eliminar registros de este módulo.",
    );
  }
}
