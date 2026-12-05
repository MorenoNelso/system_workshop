import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import * as Sentry from "@sentry/nextjs";

import { createClient } from "@/lib/supabase/server";
import type { Rol } from "@/types/database.types";

export interface SessionUser {
  id: string;
  email: string;
  nombre: string;
  rol: Rol;
  activo: boolean;
  permisos: Record<string, boolean> | null;
}

export type AuthState = {
  status: "anon" | "mfa_pending" | "authed";
};

/** True only for connectivity failures, never for invalid/expired tokens. */
function isNetworkAuthError(error: unknown): boolean {
  if (!error) return false;
  const name = (error as { name?: string }).name ?? "";
  const message = (error as { message?: string }).message ?? "";
  return (
    name === "AuthRetryableFetchError" ||
    /fetch|network|timeout|ECONN/i.test(message)
  );
}

/**
 * Authentication state without querying the DB:
 * - "anon": no session.
 * - "mfa_pending": weak session (password login OK, 2FA step missing).
 * - "authed": complete session.
 *
 * Offline, if there are valid session cookies, returns "authed".
 */
export async function getAuthState(): Promise<AuthState> {
  const supabase = await createClient();

  let user = null;
  let error: unknown = null;
  try {
    const result = await supabase.auth.getUser();
    user = result.data.user;
    error = result.error;
  } catch (err) {
    error = err;
  }

  if (!user) {
    if (!isNetworkAuthError(error)) return { status: "anon" };
    const fallback = await getUserFromCookies();
    return fallback ? { status: "authed" } : { status: "anon" };
  }

  try {
    const { data: aal } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel === "aal1" && aal?.nextLevel === "aal2") {
      return { status: "mfa_pending" };
    }
  } catch {
    // Offline: cannot verify MFA, keep the current session state.
  }

  return { status: "authed" };
}

/**
 * Tries to extract user data from the JWT in the session cookies.
 * Useful when Supabase is unreachable (offline). Only extracts basic
 * data; does NOT validate the token (Supabase does that online).
 */
async function getUserFromCookies(): Promise<SessionUser | null> {
  try {
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const authCookie = cookieStore
      .getAll()
      .find(
        (c) => c.name.startsWith("sb-") && c.name.endsWith("-auth-token"),
      );
    if (!authCookie) return null;

    // The value may be a direct JWT or a JSON array with tokens
    let token = authCookie.value;
    try {
      const parsed = JSON.parse(token);
      if (Array.isArray(parsed) && parsed.length > 0) {
        token = parsed[0].value ?? parsed[0];
      }
    } catch {
      // already a direct JWT
    }

    // Decode the JWT payload without signature verification: this only runs
    // on connectivity failures and must still reject expired tokens.
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64));

    // Standard Supabase Auth claims
    const sub = payload.sub as string | undefined;
    const email = payload.email as string | undefined;
    const exp = payload.exp as number | undefined;
    if (!sub || !email) return null;
    if (typeof exp === "number" && exp * 1000 <= Date.now()) return null;

    return {
      id: sub,
      email,
      nombre: email.split("@")[0],
      rol: "colaborador",
      activo: true,
      permisos: null,
    };
  } catch {
    return null;
  }
}

/**
 * Returns the authenticated user with their role read from `public.usuarios`,
 * or `null` if there is no session (or 2FA is not completed). Memoized with
 * `cache()` to reuse the result during a single render.
 *
 * Use: in Server Components, layouts, and server actions. Never from the client.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient();

  let user = null;
  try {
    const { data: { user: authUser }, error } = await supabase.auth.getUser();
    if (error) {
      // Only connectivity failures may fall back to the unverified cookie.
      if (!isNetworkAuthError(error)) return null;
      Sentry.captureException(error, { extra: { source: "getUser" } });
      return getUserFromCookies();
    }
    user = authUser;
  } catch (err) {
    // Network error: try to read the user from the JWT cookies
    Sentry.captureException(err, { extra: { source: "getUser" } });
    return getUserFromCookies();
  }

  if (!user) return null;

  // Weak session (2FA pending): does not count as authenticated.
  try {
    const { data: aal } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel === "aal1" && aal?.nextLevel === "aal2") return null;
  } catch {
    // Offline: cannot verify MFA, assume OK
  }

  const { data, error } = await supabase
    .from("usuarios")
    .select("id, email, nombre, rol, activo, permisos")
    .eq("id", user.id)
    .maybeSingle();

  if (error || !data || !data.activo) {
    // If it is a network error (not RLS/DB), try cookies
    if (error?.message?.includes("fetch") || error?.code === "PGRST301" || !error?.code) {
      return getUserFromCookies();
    }
    Sentry.captureMessage(
      "Usuario autenticado sin registro en public.usuarios (posible RLS o registro incompleto)",
      {
        level: "warning",
        extra: { authUserId: user.id, authUserEmail: user.email },
      },
    );
    try {
      await supabase.auth.signOut();
    } catch {
      // Offline: cannot sign out
    }
    return null;
  }

  return {
    id: data.id,
    email: data.email,
    nombre: data.nombre,
    rol: data.rol,
    activo: data.activo,
    permisos: data.permisos as Record<string, boolean> | null,
  };
});

/**
 * Requires an active session. If there is no user, redirects to `/login`.
 * Use in protected layouts / pages.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * Requires the authenticated user to have one of the listed roles.
 * If not, redirects home. RLS is the last line of defense.
 */
export async function requireRole(
  ...roles: [Rol, ...Rol[]]
): Promise<SessionUser> {
  const user = await requireUser();
  if (!roles.includes(user.rol)) redirect("/");
  return user;
}
