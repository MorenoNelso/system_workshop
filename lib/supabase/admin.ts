import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";

/**
 * Supabase client using the `service_role` key (full privileges).
 *
 * ONLY for use in Server Actions / Route Handlers under `requireRole`.
 * NEVER import from client components. If this key reaches the browser,
 * it must be rotated immediately in the Supabase dashboard.
 */
export function createAdminClient() {
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: { persistSession: false },
    },
  );
}