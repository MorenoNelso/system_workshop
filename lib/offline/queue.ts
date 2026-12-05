/**
 * Offline action queue system.
 * When the user is without internet, actions are saved in IndexedDB.
 * When the connection returns, they are resent to the server automatically.
 */
"use client";

import {
  enqueueAction,
  getPendingActions,
  markSynced,
  markFailed,
  markProcessing,
  getPendingCount,
  getPendingAndFailedActions,
  cleanupSyncedActions,
} from "./db";
import type { OfflineAction } from "./db";

type ActionHandler = (data: unknown) => Promise<{ ok: true; data?: unknown } | { ok: false; error: string }>;

const actionHandlers: Record<string, ActionHandler> = {};

let syncing = false;

/**
 * Registers a handler for an action type.
 * The handler is the client-side server action function.
 */
export function registerActionHandler(
  action: string,
  handler: ActionHandler,
): void {
  actionHandlers[action] = handler;
}

/**
 * Tries to execute an action. If it fails due to connection, it queues it.
 * Returns { offline: true } if it was left in the queue.
 */
export async function executeOrEnqueue(
  action: string,
  data: unknown,
): Promise<{ ok: true; data?: unknown } | { ok: false; error: string } | { ok: true; offline: true }> {
  const handler = actionHandlers[action];
  if (!handler) {
    return { ok: false, error: `Acción desconocida: ${action}` };
  }

  try {
    const result = await handler(data);
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isNetworkError =
      msg.includes("Failed to fetch") ||
      msg.includes("NetworkError") ||
      msg.includes("Network request failed") ||
      msg.includes("ERR_NETWORK") ||
      !navigator.onLine;

    if (isNetworkError) {
      await enqueueAction(action, data);
      return { ok: true, offline: true };
    }

    return { ok: false, error: msg };
  }
}

/**
 * Syncs all pending actions.
 * Returns { synced: number, failed: number }.
 */
export async function syncPendingActions(): Promise<{
  synced: number;
  failed: number;
  errors: string[];
}> {
  if (syncing) return { synced: 0, failed: 0, errors: [] };
  syncing = true;

  try {
    const pending = await getPendingActions();
    let synced = 0;
    let failed = 0;
    const errors: string[] = [];

    for (const action of pending) {
      const handler = actionHandlers[action.action];
      if (!handler) {
        await markFailed(action.id!, `Handler no registrado: ${action.action}`);
        failed++;
        errors.push(`Handler no registrado: ${action.action}`);
        continue;
      }

      // Mark as "processing" BEFORE executing to prevent
      // another sync instance from processing it twice
      await markProcessing(action.id!);

      try {
        const result = await handler(action.data);
        if (result.ok) {
          await markSynced(action.id!);
          synced++;
        } else {
          await markFailed(action.id!, result.error || "Error del servidor");
          failed++;
          errors.push(`${action.action}: ${result.error}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await markFailed(action.id!, msg);
        failed++;
        errors.push(`${action.action}: ${msg}`);
      }
    }

    // Clean up old actions (synced + failed with >3 retries)
    await cleanupSyncedActions();

    return { synced, failed, errors };
  } finally {
    syncing = false;
  }
}

/**
 * Returns the count of pending actions.
 */
export { getPendingCount };

/**
 * Returns all pending and failed actions (for UI).
 */
export { getPendingAndFailedActions };
export type { OfflineAction };
