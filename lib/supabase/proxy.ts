import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";

import type { Database } from "@/types/database.types";

/**
 * Public routes — accessible without an active session.
 * The rest of the app routes are protected by default.
 */
const PUBLIC_PATHS = ["/login", "/recuperar"];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

/**
 * Refreshes the Supabase session on every request and applies
 * authentication redirects (optimistic check, without querying the DB).
 *
 * Fine-grained role verification is done server-side (layout + RLS),
 * never only in the proxy.
 */
export async function updateSession(
  request: NextRequest,
): Promise<NextResponse> {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  // IMPORTANT: `getUser()` validates the token against the Auth server
  // and refreshes the cookie if needed. Do not use `getSession()`, which only
  // reads the cookie and may return tamperable data.
  const { pathname } = request.nextUrl;
  const publicRoute = isPublicPath(pathname);

  let user = null;
  let mfaPending = false;
  try {
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    user = authUser;

    // Weak session: user logged in with password but has not completed 2FA yet.
    if (user) {
      const { data: aal } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      mfaPending = aal?.currentLevel === "aal1" && aal?.nextLevel === "aal2";
    }
  } catch (err) {
    // Network error (Supabase unreachable): let it through with the existing
    // cookies. The httpOnly cookies remain valid; RLS protects the DB.
    // If there are no session cookies, the user will be redirected to /login
    // in the layout (which also handles this case).
    Sentry.captureException(err, { extra: { source: "proxy-auth" } });
    // Check for session cookies as an indicator of a previous login
    const hasSessionCookie = request.cookies.getAll().some(
      (c) => c.name.startsWith("sb-") && c.name.endsWith("-auth-token"),
    );
    if (!hasSessionCookie && !publicRoute) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("redirect", pathname);
      return NextResponse.redirect(url);
    }
    // If there are cookies, let it through — the layout will decide
    return supabaseResponse;
  }

  // No session trying to access a protected route → /login
  if (!user && !publicRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("redirect", pathname);
    return NextResponse.redirect(url);
  }

  // Weak session (2FA pending) on a protected route → back to /login
  // to show the TOTP code step.
  if (user && mfaPending && !publicRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("mfa", "1");
    return NextResponse.redirect(url);
  }

  // User with a complete session trying to view /login or /recuperar → home
  // (Only if not bounced with a ?redirect=... parameter)
  if (
    user &&
    !mfaPending &&
    publicRoute &&
    !request.nextUrl.searchParams.has("redirect")
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
