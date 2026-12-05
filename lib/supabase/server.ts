import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import type { Database } from "@/types/database.types";

/**
 * Supabase client for use in Server Components, Server Actions, and Route Handlers.
 *
 * Automatically manages the httpOnly session cookies via `@supabase/ssr`.
 * In Next.js 16 `cookies()` is async, which is why this helper is too.
 *
 * IMPORTANT: never import this file from client components.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // The `setAll` method was called from a Server Component. It can be
            // ignored if there is a proxy (`proxy.ts`) refreshing the session.
          }
        },
      },
    },
  );
}
