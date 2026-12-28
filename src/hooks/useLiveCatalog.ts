"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { ShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import { LiveCatalogStore, type LiveCatalogSnapshot } from "@/lib/pos/live-catalog-store";
import type { LedgerEvent, PosInventoryResponse } from "@/lib/pos/schemas";
import { isPublicDemo } from "@/lib/public-demo/config";
import { getBrowserClient, realtimeAvailable } from "@/lib/supabase/browser";

function browserClientOrNull() {
  // There is no Realtime in the public demo: the till polls.
  if (isPublicDemo()) return null;
  try {
    return getBrowserClient();
  } catch (err) {
    // NEXT_PUBLIC_SUPABASE_* not configured: the till polls GET /api/pos/inventory instead.
    log.warn("realtime.client_unavailable", {}, err);
    return null;
  }
}

export interface LiveCatalog extends LiveCatalogSnapshot {
  /** Applies a ledger row this till just wrote (deduplicated by ledger id against Realtime and snapshots). */
  applyLedger: (event: LedgerEvent) => void;
}

/**
 * Products, per-shop stock and transfer requests, seeded from the server render
 * and kept live with Supabase Realtime plus periodic reconciliation.
 */
export function useLiveCatalog(initial: PosInventoryResponse, shopId: ShopId): LiveCatalog {
  const [store] = useState(
    () =>
      new LiveCatalogStore(initial, {
        getClient: browserClientOrNull,
        realtimeAvailable,
        shopId,
      }),
  );
  // The store is seeded from server props, so the server snapshot is the same object.
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  useEffect(() => {
    store.start();
    return store.stop;
  }, [store]);

  return { ...snapshot, applyLedger: store.applyLedger };
}
