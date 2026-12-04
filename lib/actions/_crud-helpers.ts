import { createHash } from "node:crypto";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export type ActionResult<T = unknown> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

/** Cliente Supabase con sesión verificada (server-side). */
export async function db() {
  await requireUser();
  return createClient();
}

/** Mensaje amigable para errores de FK / restricciones de la DB. */
export function friendlyDbError(action: string): string {
  return `No se pudo ${action}. Verifica los datos e intenta de nuevo.`;
}

/** Refresca la vista del módulo en el server. */
export function touch(path: string) {
  revalidatePath(path);
}

/**
 * Prevents duplicate inserts from double clicks or repeated submits by
 * holding a short-lived database lock for the whole action. Locks expire,
 * so a crashed request cannot block the action forever.
 */
function lockKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export async function runOnce<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const lockId = lockKey(key);
  const supabase = await createClient();

  const { data: acquired, error } = await supabase.rpc("try_lock", {
    p_key: lockId,
  });

  // Fail open: a missing or broken lock function must not block writes.
  if (error) return fn();

  if (!acquired) {
    throw new Error(
      "Ya hay una solicitud en proceso para este registro. Espera un momento e intenta de nuevo.",
    );
  }

  try {
    return await fn();
  } finally {
    await supabase.rpc("release_lock", { p_key: lockId });
  }
}
