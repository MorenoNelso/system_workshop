export interface Field {
  /** Attribute name (key in the record). */
  name: string;
  /** Visible label of the field. */
  label: string;
  type?:
    | "text"
    | "number"
    | "email"
    | "select"
    | "textarea"
    | "checkbox";
  /** Input placeholder. */
  placeholder?: string;
  /** Options for type="select" (value = uuid, label = text). */
  options?: { value: string; label: string }[];
  /** For type="number": minimum and step. */
  min?: number;
  step?: number;
  required?: boolean;
  /** If the record comes with relation `column: { nombre }`, the field displays it. */
  selectLabel?: (row: Record<string, unknown>) => string;
  /** Function to read the value from the record (defaults to row[name]). */
  get?: (row: Record<string, unknown>) => unknown;
  /** Function to write the value into the FormData. */
  set?: (fd: FormData, value: unknown) => void;
  /**
   * Controls whether the field is shown in the form.
   * - `true` / `undefined` → always visible
   * - `false` → always hidden
   * - function → evaluated with the current record (null on creation)
   */
  visible?: boolean | ((row: Record<string, unknown> | null) => boolean);
}

export interface CrudAction {
  label: string;
  /** id only applies to update/delete (create ignores it). */
  run: (
    id: string,
    raw: Record<string, unknown>,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface CrudConfig {
  title: string;
  singular: string;
  description?: string;
  fields: Field[];
  /** Columns to display in the table (Field names). */
  columns: string[];
  /** Function to get the id of a row. */
  getId?: (row: Record<string, unknown>) => string;
  create: CrudAction;
  update: CrudAction;
  delete: CrudAction;
  /** Hide the create button (for roles without permission). */
  hideCreate?: boolean;
  /** Hide the delete actions column. */
  hideDelete?: boolean;
  /** Hide the edit button (for role-based read-only pages). */
  hideEdit?: boolean;
  /** Extra per-row actions (e.g. "+ Entry" button). */
  rowActions?: CrudRowAction[];
  /** Fields used for text search (if defined, a search box appears). */
  searchFields?: string[];
}

export interface CrudRowAction {
  label: string;
  /** Returns an optional color/badge for the button. */
  className?: string;
  onClick: (row: Record<string, unknown>) => void;
}
