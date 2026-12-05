import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";

/**
 * Currency conversion engine.
 *
 * Rates are ALWAYS entered manually (never automatic). Each row in
 * `tasas_cambio` represents: "1 unit of moneda_origen = `tasa` units of
 * moneda_destino". The "current" rate of a pair is the most recent by date.
 *
 * Golden rule: converting at the current rate is only for DISPLAYING
 * equivalents on screen. Amounts stored in documents (invoices, order
 * details) are never recalculated: they use their `tasa_aplicada` snapshot.
 */

export type TasasVigentes = Record<string, number>;

/**
 * Returns the current rates (the most recent per origin→destination pair).
 * Map keyed by "originId:destinationId" → rate.
 */
export async function getTasasVigentes(
  supabase: SupabaseClient<Database>,
): Promise<TasasVigentes> {
  const { data } = await supabase
    .from("tasas_cambio")
    .select("moneda_origen_id, moneda_destino_id, tasa, fecha")
    .order("fecha", { ascending: false });

  return construirTasasVigentes(data ?? []);
}

/**
 * Pure logic: filters the rate rows and keeps the most recent per pair.
 * Separated from the query so it can be tested without Supabase.
 */
export function construirTasasVigentes(
  filas: { moneda_origen_id: string; moneda_destino_id: string; tasa: number; fecha: string }[],
): TasasVigentes {
  const tasas: TasasVigentes = {};
  const vistos = new Set<string>();
  for (const t of filas) {
    const key = `${t.moneda_origen_id}:${t.moneda_destino_id}`;
    if (!vistos.has(key)) {
      vistos.add(key);
      tasas[key] = Number(t.tasa);
    }
  }
  return tasas;
}

/**
 * Converts an amount from one currency to another using the current rates.
 * Looks for the direct pair first and, if missing, the inverse.
 * Returns `null` if there is no way to convert (rate not registered).
 */
export function convertir(
  monto: number,
  fromId: string,
  toId: string,
  tasas: TasasVigentes,
): number | null {
  if (fromId === toId) return monto;

  const directa = tasas[`${fromId}:${toId}`];
  if (directa !== undefined) return monto * directa;

  const inversa = tasas[`${toId}:${fromId}`];
  if (inversa !== undefined && inversa !== 0) return monto / inversa;

  return null;
}

/** Formats a number with 2 decimals (decimal point) for display. */
export function fmtMonto(monto: number | null | undefined): string {
  if (monto === null || monto === undefined) return "—";
  return Number(monto).toFixed(2);
}

export async function getMonedaBaseYTasas(
  supabase: SupabaseClient<Database>,
): Promise<{ monedaBase: { id: string; codigo: string } | undefined; tasas: TasasVigentes }> {
  const { data: monedas } = await supabase.from("monedas").select("id, codigo").order("codigo");
  const monedaBase = monedas?.[0];
  const tasas = await getTasasVigentes(supabase);
  return { monedaBase, tasas };
}