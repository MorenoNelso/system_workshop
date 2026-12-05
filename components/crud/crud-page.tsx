import { CrudClient } from "./crud-client";
import type { CrudConfig } from "./types";

interface PageProps {
  config: CrudConfig;
  fetchRows: () => Promise<Record<string, unknown>[]>;
}

/**
 * Server component that loads the rows and delegates the interactive CRUD to the client.
 * The fetch happens on the server; while waiting, Next.js shows the
 * route's `loading.tsx` (skeleton).
 */
export async function CrudPage({ config, fetchRows }: PageProps) {
  const rows = await fetchRows();
  return <CrudClient config={config} rows={rows} />;
}
