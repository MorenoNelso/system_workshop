"use client";

import { useMemo } from "react";
import { CrudClient } from "@/components/crud/crud-client";
import type { CrudConfig } from "@/components/crud/types";
import {
  createEmpleado,
  updateEmpleado,
  deleteEmpleado,
  type ResumenEmpleado,
} from "@/lib/actions/empleados";

import { crudRoleOverrides, type RolUsuario } from "@/lib/role-utils";

interface Props {
  initialRows: Record<string, unknown>[];
  resumen: ResumenEmpleado[];
  userRole: RolUsuario;
}

export function EmpleadosClient({ initialRows, resumen, userRole }: Props) {
  const perms = crudRoleOverrides(userRole, {
    allowCreateForColaborador: false,
    allowEditForColaborador: false,
  });

  const resumenMap = useMemo(() => {
    const map: Record<string, ResumenEmpleado> = {};
    for (const r of resumen) {
      if (r.empleado_id) map[r.empleado_id] = r;
    }
    return map;
  }, [resumen]);

  const config: CrudConfig = useMemo(
    () => ({
      title: "Empleados y Mecánicos",
      singular: "empleado",
      description: "Gestiona el equipo de trabajo y comisiones.",
      fields: [
        {
          name: "nombre",
          label: "Nombre completo",
          type: "text",
          required: true,
          get: (row) => {
            const nombre = (row.nombre as string) ?? "";
            const usuario = (row.usuario as { rol?: string } | null)?.rol;
            const es = usuario === "administrador";
            return es ? `${nombre} — Dueño` : nombre;
          },
        },
        { name: "telefono", label: "Teléfono", type: "text" },
        {
          name: "porcentaje_comision",
          label: "% Comisión por Trabajo",
          type: "number",
          min: 0,
          step: 1,
          placeholder: "Ej: 30",
          visible: () => userRole === "administrador",
          get: (row) => {
            const porc = (row.porcentaje_comision as number) ?? 30;
            return `${porc}%`;
          },
        },
        {
          name: "documento",
          label: "Documento",
          type: "text",
          visible: () => userRole === "administrador",
          get: (row) => row.documento ?? "",
        },
        {
          name: "tipo_vinculacion",
          label: "Tipo de Vinculación",
          type: "select",
          visible: () => userRole === "administrador",
          options: [
            { value: "salario_fijo", label: "Salario Fijo" },
            { value: "comision", label: "Comisión" },
            { value: "mixto", label: "Mixto" },
          ] as const,
          get: (row) => (row.tipo_vinculacion as string) ?? "comision",
        },
        {
          name: "salario_base",
          label: "Salario Base",
          type: "number",
          visible: () => userRole === "administrador",
          min: 0,
          step: 100000,
          placeholder: "Ej: 2000000",
          get: (row) => (row.salario_base as number) ?? 0,
        },
        {
          name: "moneda_salario_id",
          label: "Moneda Salario",
          type: "select",
          visible: () => userRole === "administrador",
          options: [
            { value: "COP", label: "COP" },
            { value: "USD", label: "USD" },
            { value: "VES", label: "VES" },
          ] as const,
          get: (row) => (row.moneda_salario_id as string) ?? "COP",
        },
        {
          name: "_total_ganado",
          label: "Total Ganado",
          type: "text",
          visible: false,
          get: (row) => {
            // "—" instead of "$0.00": with no entry it's unknown whether it's a real zero
            // (employee with no jobs) or unloaded data (collaborator).
            const r = resumenMap[row.id as string];
            if (!r) return "—";
            return `$${r.total_ganado.toFixed(2)}`;
          },
        },
        { name: "activo", label: "Activo", type: "checkbox" },
      ],
      columns: [
        "nombre",
        "telefono",
        "porcentaje_comision",
        "documento",
        "tipo_vinculacion",
        "salario_base",
        "moneda_salario_id",
        "_total_ganado",
        "activo",
      ],
      create: { label: "crear", run: (_id, r) => createEmpleado(r) },
      update: { label: "editar", run: (id, r) => updateEmpleado(id, r) },
      delete: { label: "eliminar", run: (id) => deleteEmpleado(id) },
      ...perms,
    }),
    [resumenMap, perms, userRole],
  );

  return <CrudClient config={config} rows={initialRows} />;
}
