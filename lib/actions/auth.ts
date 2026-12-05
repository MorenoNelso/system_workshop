"use server";

import QRCode from "qrcode";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { rateLimitLogin, rateLimitMfa, rateLimitOtpVerify, rateLimitRecuperacion } from "@/lib/rate-limit";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL
  ?? (process.env.NODE_ENV === "production"
    ? (() => { throw new Error("NEXT_PUBLIC_SITE_URL no está definido en producción"); })()
    : "http://localhost:3000");

/* ------------------------------------------------------------------ */
/* Login + MFA                                                         */
/* ------------------------------------------------------------------ */

export type LoginState = {
  errors?: {
    email?: string[];
    password?: string[];
  };
  message?: string;
  /** true if the user must complete the 2FA (TOTP) step. */
  mfa?: boolean;
} | undefined;

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, { message: "Ingresa tu correo." })
    .email({ message: "El correo no es válido." }),
  password: z.string().min(1, { message: "Ingresa tu contraseña." }),
});

/** Safe route after login: internal paths only. */
function safeRedirect(input: unknown): string {
  if (typeof input !== "string") return "/";
  if (!input.startsWith("/") || input.startsWith("//")) return "/";
  if (input.startsWith("/login") || input.startsWith("/recuperar")) return "/";
  return input;
}

export async function login(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors };
  }

  if (!(await rateLimitLogin(parsed.data.email))) {
    return { message: "Demasiados intentos fallidos. Espera 15 minutos e intenta de nuevo." };
  }

  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  if (error || !data.session) {
    // Generic message: do not confirm whether the email exists.
    return { message: "Correo o contraseña incorrectos." };
  }

  // If the user has 2FA (verified TOTP), require the second step.
  const { data: aal } =
    await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal1" && aal?.nextLevel === "aal2") {
    return { mfa: true };
  }

  const redirectTo = safeRedirect(formData.get("redirect"));
  redirect(redirectTo);
}

/** Second login step: verifies the TOTP code of the active factor. */
export async function verificarMfa(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const code = String(formData.get("code") ?? "").trim();
  if (!/^\d{6}$/.test(code)) {
    return { message: "El código debe tener 6 dígitos." };
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { message: "Sesi\u00f3n no v\u00e1lida. Vuelve a iniciar sesi\u00f3n." };

  if (!(await rateLimitMfa(user.id))) {
    return { message: "Demasiados intentos. Espera 15 minutos e intenta de nuevo." };
  }

  const factor = (user.factors ?? []).find((f) => f.status === "verified");
  if (!factor)
    return { message: "No se encontró un factor 2FA. Vuelve a iniciar sesión." };

  const { data: challenge, error: challengeError } =
    await supabase.auth.mfa.challenge({ factorId: factor.id });
  if (challengeError)
    return { message: "No se pudo iniciar la verificación. Intenta de nuevo." };

  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId: factor.id,
    challengeId: challenge.id,
    code,
  });
  if (verifyError) return { message: "El código no es válido. Intenta de nuevo." };

  const redirectTo = safeRedirect(formData.get("redirect"));
  redirect(redirectTo);
}

export async function logout(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

/* ------------------------------------------------------------------ */
/* Password recovery via OTP (6-digit code)                           */
/* ------------------------------------------------------------------ */

export type RecuperarState = {
  message?: string;
  email?: string;
} | undefined;

const emailSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, { message: "Ingresa tu correo." })
    .email({ message: "El correo no es válido." }),
});

/**
 * Requests the OTP code. The message is ALWAYS generic (does not reveal whether
 * the email exists). The email template in Supabase must show the numeric
 * token (`{{ .Token }}`), not an auto-login link.
 */
export async function solicitarRecuperacion(
  _prevState: RecuperarState,
  formData: FormData,
): Promise<RecuperarState> {
  const parsed = emailSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { message: parsed.error.issues[0]?.message ?? "Correo inv\u00e1lido." };
  }

  if (!(await rateLimitRecuperacion(parsed.data.email))) {
    return { message: "Demasiadas solicitudes. Espera 15 minutos e intenta de nuevo." };
  }

  const supabase = await createClient();
  // `shouldCreateUser: false`: do not register new accounts from recovery.
  await supabase.auth.signInWithOtp({
    email: parsed.data.email,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: `${SITE_URL}/login`,
    },
  });

  return {
    message:
      "Si el correo está registrado, recibirás un código de 6 dígitos válido por 10 minutos.",
    email: parsed.data.email,
  };
}

const recuperarSchema = z
  .object({
    email: z
      .string()
      .trim()
      .min(1, { message: "Ingresa tu correo." })
      .email({ message: "El correo no es válido." }),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, { message: "El código debe tener 6 dígitos." }),
    password: z
      .string()
      .min(10, { message: "La contraseña debe tener al menos 10 caracteres." }),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, {
    message: "Las contraseñas no coinciden.",
    path: ["confirm"],
  });

export async function verificarCodigoRecuperacion(
  _prevState: RecuperarState,
  formData: FormData,
): Promise<RecuperarState> {
  const parsed = recuperarSchema.safeParse({
    email: formData.get("email"),
    code: formData.get("code"),
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) {
    return { message: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  }

  if (!(await rateLimitOtpVerify(parsed.data.email))) {
    return { message: "Demasiados intentos. Espera unos minutos e intenta de nuevo." };
  }

  const supabase = await createClient();

  const { error: verifyError } = await supabase.auth.verifyOtp({
    email: parsed.data.email,
    token: parsed.data.code,
    type: "email",
  });
  if (verifyError) {
    return {
      message: "El código no es válido o ya expiró. Solicita uno nuevo.",
    };
  }

  const { error: updateError } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });
  await supabase.auth.signOut();
  if (updateError) {
    return { message: "No se pudo actualizar la contraseña. Intenta de nuevo." };
  }

  redirect("/login");
}

/* ------------------------------------------------------------------ */
/* 2FA / TOTP (admin only)                                             */
/* ------------------------------------------------------------------ */

export type EnrollResult =
  | { ok: true; factorId: string; qrDataUrl: string; secret: string }
  | { ok: false; error: string };

/** Starts TOTP enrollment and returns the QR code to scan. */
export async function enrollTotp(): Promise<EnrollResult> {
  await requireRole("administrador");
  const supabase = await createClient();

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
  });
  if (error || !data)
    return { ok: false, error: "No se pudo iniciar la configuración 2FA." };

  const qrDataUrl = await QRCode.toDataURL(data.totp.qr_code);
  return {
    ok: true,
    factorId: data.id,
    qrDataUrl,
    secret: data.totp.secret,
  };
}

export type ConfirmEnrollResult = { ok: boolean; error?: string };

/** Confirms enrollment by verifying a code from the authenticator app. */
export async function confirmarEnroll(
  factorId: string,
  code: string,
): Promise<ConfirmEnrollResult> {
  await requireRole("administrador");
  const supabase = await createClient();

  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) return { ok: false, error: "El código debe tener 6 dígitos." };

  const { data: challenge, error: challengeError } =
    await supabase.auth.mfa.challenge({ factorId });
  if (challengeError) return { ok: false, error: "No se pudo verificar el código." };

  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challenge.id,
    code: trimmed,
  });
  if (verifyError) return { ok: false, error: "El código no es válido. Escanéalo de nuevo." };

  return { ok: true };
}

export type TfaResult = { ok: boolean; error?: string };

/** Disables 2FA for the current administrator. */
export async function desactivarTotp(): Promise<TfaResult> {
  await requireRole("administrador");
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const factor = (user?.factors ?? []).find((f) => f.factor_type === "totp");
  if (!factor) return { ok: true };

  const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
  if (error) return { ok: false, error: "No se pudo desactivar el 2FA." };
  return { ok: true };
}