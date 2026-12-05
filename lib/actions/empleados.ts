"use server";

import { empleadoSchema, validate } from "@/lib/schemas";
import { requireRole } from "@/lib/auth/session";
import { convertir, getTasasVigentes } from "@/lib/currency";
import {
  db,
  friendlyDbError,
  runOnce,
  touch,
  type ActionResult,
} from "@/lib/actions/_crud-helpers";

const PATH = "/empleados";

interface EmpleadoCleanData {
  usuario_id?: string;
  nombre: string;
  documento?: string;
  telefono?: string;
  tipo_vinculacion?: "salario_fijo" | "comision" | "mixto";
  salario_base?: number;
  moneda_salario_id?: string;
  porcentaje_comision?: number;
  activo: boolean;
}

/** Converts null to undefined for Supabase types compatibility */
function cleanEmpleadoData(data: Record<string, unknown>): EmpleadoCleanData {
  return {
    nombre: data.nombre as string,
    activo: (data.activo as boolean) ?? true,
    ...(data.usuario_id != null ? { usuario_id: data.usuario_id as string } : {}),
    ...(data.documento != null ? { documento: data.documento as string } : {}),
    ...(data.telefono != null ? { telefono: data.telefono as string } : {}),
    ...(data.tipo_vinculacion != null ? { tipo_vinculacion: data.tipo_vinculacion as "salario_fijo" | "comision" | "mixto" } : {}),
    ...(data.salario_base != null ? { salario_base: Number(data.salario_base) } : {}),
    ...(data.moneda_salario_id != null ? { moneda_salario_id: data.moneda_salario_id as string } : {}),
    ...(data.porcentaje_comision != null ? { porcentaje_comision: Number(data.porcentaje_comision) } : {}),
  };
}

export async function listEmpleados() {
  const supabase = await db();
  const { data, error } = await supabase
    .from("empleados")
    .select("*, usuario:usuarios(email, rol), moneda_salario:monedas(simbolo)")
    .order("nombre");
  if (error) return [];
  return data;
}

/**
 * Restricted view for collaborators: operational fields only (no salary,
 * document, employment type or currency). RLS does not filter columns, so
 * the restriction is enforced here on the server.
 */
export async function listEmpleadosPublicos() {
  const supabase = await db();
  const { data, error } = await supabase
    .from("empleados")
    .select("id, nombre, telefono, porcentaje_comision, activo, usuario:usuarios(email, rol)")
    .order("nombre");
  if (error) return [];
  return data;
}

export async function listMecanicosActivos() {
  const supabase = await db();
  const { data, error } = await supabase
    .from("empleados")
    .select("id, nombre, tipo_vinculacion, porcentaje_comision, usuario:usuarios(rol)")
    .eq("activo", true)
    .order("nombre");
  if (error) return [];
  // es_dueno: linked to an administrator. Their commission is not a cost
  // (it stays in the workshop); the preview and getGanancias treat it that way.
  // Note: with a single admin (the workshop model) it is unambiguous.
  return (data ?? []).map((m) => ({
    id: m.id,
    nombre: m.nombre,
    tipo_vinculacion: m.tipo_vinculacion,
    porcentaje_comision: m.porcentaje_comision,
    es_dueno: (m.usuario as unknown as { rol?: string } | null)?.rol === "administrador",
  }));
}

export async function createEmpleado(raw: unknown): Promise<ActionResult> {
  await requireRole("administrador");
  const parsed = validate(empleadoSchema, raw);
  if (!parsed.ok) return parsed;

  const key = `create:empleados:${JSON.stringify(parsed.data)}`;

  return runOnce<ActionResult>(key, async () => {
    const supabase = await db();
    const { data, error } = await supabase
      .from("empleados")
      .insert(cleanEmpleadoData(parsed.data))
      .select("*, usuario:usuarios(email), moneda_salario:monedas(simbolo)")
      .single();
    if (error) return { ok: false, error: friendlyDbError("crear el empleado") };
    touch(PATH);
    return { ok: true, data };
  });
}

export async function updateEmpleado(
  id: string,
  raw: unknown,
): Promise<ActionResult> {
  await requireRole("administrador");
  const parsed = validate(empleadoSchema, raw);
  if (!parsed.ok) return parsed;
  const supabase = await db();
  const { data, error } = await supabase
    .from("empleados")
    .update(cleanEmpleadoData(parsed.data))
    .eq("id", id)
    .select("*, usuario:usuarios(email), moneda_salario:monedas(simbolo)")
    .single();
  if (error) return { ok: false, error: friendlyDbError("actualizar el empleado") };
  touch(PATH);
  return { ok: true, data };
}

export async function deleteEmpleado(id: string): Promise<ActionResult> {
  await requireRole("administrador");
  const supabase = await db();
  const { error } = await supabase.from("empleados").delete().eq("id", id);
  if (error)
    return {
      ok: false,
      error: "No se pudo eliminar. Es posible que el empleado tenga órdenes o mano de obra asociadas.",
    };
  touch(PATH);
  return { ok: true };
}

export interface ResumenEmpleado {
  empleado_id: string;
  nombre: string;
  total_ganado: number;
  cantidad_trabajos: number;
}

export async function getResumenEmpleados(): Promise<ResumenEmpleado[]> {
  await requireRole("administrador");
  const supabase = await db();

  // Run the 4 queries in parallel
  const [{ data: moOrdenes }, { data: moDirecta }, { data: moAyudantes }, { data: monedas }] =
    await Promise.all([
      supabase
        .from("orden_detalle_mano_obra")
        .select("empleado_id, comision_calculada, moneda_id"),
      supabase
        .from("factura_detalle_servicios")
        .select("empleado_id, comision_calculada, moneda_id"),
      supabase
        .from("orden_detalle_mano_obra")
        .select("ayudante_id, ayudante_monto, moneda_id"),
      supabase.from("monedas").select("id, codigo").order("codigo"),
    ]);

  const monedaBase = (monedas ?? [])[0];
  if (!monedaBase) return [];
  const tasas = await getTasasVigentes(supabase);

  // Build the summary map (everything converted to the base currency)
  const resumen: Record<string, { total: number; trabajos: number }> = {};

  function agregar(
    id: string | null,
    monto: number | null,
    monedaId: string,
  ): void {
    if (!id) return;
    if (!resumen[id]) resumen[id] = { total: 0, trabajos: 0 };
    const conv = convertir(Number(monto ?? 0), monedaId, monedaBase.id, tasas);
    if (conv !== null) resumen[id].total += conv;
    resumen[id].trabajos += 1;
  }

  for (const item of moOrdenes ?? []) {
    agregar(item.empleado_id, item.comision_calculada, item.moneda_id);
  }

  for (const item of moDirecta ?? []) {
    agregar(item.empleado_id, item.comision_calculada, item.moneda_id);
  }

  for (const item of moAyudantes ?? []) {
    agregar(item.ayudante_id, item.ayudante_monto, item.moneda_id);
  }

  // Get employee names
  const ids = Object.keys(resumen);
  if (ids.length === 0) return [];

  const { data: empleados } = await supabase
    .from("empleados")
    .select("id, nombre")
    .in("id", ids);

  const nombres: Record<string, string> = {};
  for (const e of empleados ?? []) {
    nombres[e.id] = e.nombre;
  }

  return ids.map((id) => ({
    empleado_id: id,
    nombre: nombres[id] ?? "Desconocido",
    total_ganado: Number(resumen[id].total.toFixed(2)),
    cantidad_trabajos: resumen[id].trabajos,
  }));
}
