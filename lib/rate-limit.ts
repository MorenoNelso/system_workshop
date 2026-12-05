/**
 * Distributed rate limiter via Supabase (works in serverless).
 *
 * Uses the rate_limits table (docs/tabla-rate-limits.sql) to persist
 * counters across cold starts. The RPC check_rate_limit() function
 * handles the logic atomically in the DB.
 *
 * Fallback: if the DB is unavailable, allow the action
 * (degrades to "no rate limiting" instead of blocking legitimate users).
 */

import { createClient } from "@/lib/supabase/server";

async function checkLimit(
  identifier: string,
  max: number,
  windowMs: number,
): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("check_rate_limit", {
      p_id: identifier,
      p_max: max,
      p_window_ms: windowMs,
    });

    if (error) return true; // fallback: allow
    return data === true;
  } catch {
    return true; // fallback: allow
  }
}

/** Cleanup of expired records (call periodically). */
export async function cleanupRateLimits(): Promise<void> {
  try {
    const supabase = await createClient();
    await supabase.rpc("cleanup_rate_limits");
  } catch {
    // ignore cleanup errors
  }
}

/** Strict limit for login attempts (5 per 15 min). */
export function rateLimitLogin(email: string): Promise<boolean> {
  return checkLimit(`login:${email}`, 5, 15 * 60_000);
}

/** Limit for MFA verification (5 per 15 min). */
export function rateLimitMfa(userId: string): Promise<boolean> {
  return checkLimit(`mfa:${userId}`, 5, 15 * 60_000);
}

/** Limit for recovery requests (3 per 15 min). */
export function rateLimitRecuperacion(email: string): Promise<boolean> {
  return checkLimit(`recuperar:${email}`, 3, 15 * 60_000);
}

/** Limit for invoice creation (10 per 15 min per user). */
export function rateLimitFactura(userId: string): Promise<boolean> {
  return checkLimit(`factura:${userId}`, 10, 15 * 60_000);
}

/** Limit for OTP code verification (5 per 15 min per email). */
export function rateLimitOtpVerify(email: string): Promise<boolean> {
  return checkLimit(`otp:${email}`, 5, 15 * 60_000);
}

/** Limit for payment registration (10 per 15 min per user). */
export function rateLimitPago(userId: string): Promise<boolean> {
  return checkLimit(`pago:${userId}`, 10, 15 * 60_000);
}

/** Limit for admin-only actions (20 per 15 min per user). */
export function rateLimitAdmin(userId: string): Promise<boolean> {
  return checkLimit(`admin:${userId}`, 20, 15 * 60_000);
}
