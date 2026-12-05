/**
 * Toggle for the OTP-based password recovery flow.
 *
 * Off by default: the workshop runs with 2 local users and recovery is
 * done manually (the admin resets from Supabase). The 6-digit code flow
 * requires a custom SMTP with the `{{ .Token }}` template (Supabase's
 * free SMTP does not allow editing it).
 *
 * To re-enable: `NEXT_PUBLIC_ENABLE_PASSWORD_RECOVERY=true` in the
 * environment + SMTP configured. No code changes needed.
 */
export const RECUPERACION_HABILITADA =
  process.env.NEXT_PUBLIC_ENABLE_PASSWORD_RECOVERY === "true";
