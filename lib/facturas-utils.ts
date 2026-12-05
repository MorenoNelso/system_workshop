/**
 * Pure invoicing logic (testable without Supabase).
 */

/**
 * Indicates whether an order already has an ACTIVE invoice associated.
 *
 * `anulada` invoices do not count: voiding frees the order to be
 * re-invoiced (partial index `idx_facturas_orden_activa`). An object without
 * `estado_pago` is assumed active (compatibility with old calls).
 *
 * Supabase returns a 1:1 relation as an `[]` array when there is no row,
 * or `null` if the relation was not requested. This function normalizes both.
 */
export function ordenYaTieneFactura(factura: unknown): boolean {
  if (factura === null || factura === undefined) return false;
  const filas = Array.isArray(factura) ? factura : [factura];
  if (filas.length === 0) return false;
  return filas.some((f) => {
    if (f === null || f === undefined || typeof f !== "object") return true;
    const estado = (f as { estado_pago?: unknown }).estado_pago;
    // Without a known status it is assumed active (do not block by default).
    return estado === undefined || estado !== "anulada";
  });
}

/**
 * Order statuses that can be invoiced (finished or delivered).
 */
export const ESTADOS_FACTURABLES = ["terminado", "entregado"] as const;

export function ordenEsFacturable(estado: string): boolean {
  return (ESTADOS_FACTURABLES as readonly string[]).includes(estado);
}

/**
 * Determines whether an insert error is a uniqueness violation (23505),
 * meaning the order was already invoiced by another concurrent request.
 */
export function esErrorFacturaDuplicada(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "23505") return true;
  return /duplicate|unique|ya existe|already exists/i.test(error.message ?? "");
}

export interface LineaGananciaRepuesto {
  cantidad: number;
  precioVenta: number;
  precioCosto: number | null;
}

export interface LineaGananciaManoObra {
  monto: number;
  comision: number | null;
}

/** Cent tolerance when comparing converted amounts. */
export const EPS_COBRO = 0.01;

/**
 * Applies an installment to an invoice balance (all in the same currency).
 * - If it covers the balance (with tolerance) → `pagada`, remainder 0.
 * - Otherwise → `cuotas`, with the remaining balance.
 * Single source used by `registrarPago` and covered by tests.
 */
export function aplicarAbono(
  total: number,
  cobradoPrevio: number,
  pago: number,
): { estado: "cuotas" | "pagada"; cobrado: number; saldoRestante: number } {
  const cobrado = Number((cobradoPrevio + pago).toFixed(2));
  const saldoRestante = Number(Math.max(0, total - cobrado).toFixed(2));
  if (saldoRestante <= EPS_COBRO) {
    return { estado: "pagada", cobrado, saldoRestante: 0 };
  }
  return { estado: "cuotas", cobrado, saldoRestante };
}

/**
 * Calculates the profit of a sale:
 * income  = sale of parts + labor
 * expense = cost of parts sold
 * workshop profit = income − expense − mechanic commission.
 */
export function calcularGanancia(
  repuestos: LineaGananciaRepuesto[],
  manoObra: LineaGananciaManoObra[],
): { ingreso: number; egreso: number; comision: number; ganancia: number } {
  let ingreso = 0;
  let egreso = 0;
  for (const r of repuestos) {
    ingreso += r.precioVenta * r.cantidad;
    if (r.precioCosto !== null) egreso += r.precioCosto * r.cantidad;
  }
  let comision = 0;
  for (const m of manoObra) {
    ingreso += m.monto;
    if (m.comision !== null) comision += m.comision;
  }
  return { ingreso, egreso, comision, ganancia: ingreso - egreso - comision };
}