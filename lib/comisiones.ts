/**
 * Commission calculation — pure logic (no Supabase), single source of truth.
 * Used by `agregarManoObraAOrden`, `createFacturaDirecta` and covered by tests.
 *
 * Priority (same in both flows):
 *  1. `montoAPagar` (agreed fixed amount) → used as-is.
 *  2. `porcentaje` → `round(monto * % / 100, 2)`.
 *  3. Neither → `null` (no calculable commission, NOT zero).
 *
 * Note: `0` is a valid value (explicit $0 commission), distinct from `null`.
 */
export function calcularComision(
  monto: number,
  porcentaje: number | null | undefined,
  montoAPagar?: number | null | undefined,
): number | null {
  if (montoAPagar !== null && montoAPagar !== undefined) {
    return montoAPagar;
  }
  if (porcentaje !== null && porcentaje !== undefined) {
    return Number(((monto * porcentaje) / 100).toFixed(2));
  }
  return null;
}

/**
 * Splits a labor line: what the client pays minus what the mechanic and
 * assistant take stays in the workshop. Everything in the same currency.
 */
export function repartirManoObra(
  monto: number,
  pagoMecanico: number | null,
  ayudaMonto: number | null,
): { mecanico: number; ayudante: number; taller: number } {
  const mecanico = pagoMecanico ?? 0;
  const ayudante = ayudaMonto ?? 0;
  return {
    mecanico,
    ayudante,
    taller: Number((monto - mecanico - ayudante).toFixed(2)),
  };
}
