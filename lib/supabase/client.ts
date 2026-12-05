"use client";

import { createBrowserClient } from "@supabase/ssr";

import type { Database } from "@/types/database.types";

/**
 * Supabase client for use in Client Components ("use client").
 *
 * Uses the public anon key and the real protection is provided by DB-side RLS.
 * Always prefer server actions / server components; this client is kept
 * available for specific cases (for example, realtime subscriptions).
 */
export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
