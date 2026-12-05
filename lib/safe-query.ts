/**
 * Wraps a Promise so the offline page does not crash.
 * If the promise fails (Supabase unreachable), returns an empty fallback.
 * Perfect for Server Components that read from the DB.
 */
export async function safeQuery<T>(
  promise: Promise<T>,
  fallback?: T,
): Promise<T> {
  try {
    return await promise;
  } catch {
    return (fallback ?? ([] as unknown as T));
  }
}
