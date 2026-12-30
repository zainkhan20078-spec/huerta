"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { ShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import { copyOf } from "@/lib/offline-pages/copy";
import { getBrowserOutbox } from "@/lib/offline/outbox";
import type { ClockMark } from "@/lib/offline/till-clock";
import { LiveCatalogStore, type LiveCatalogSnapshot, type PollListener } from "@/lib/pos/live-catalog-store";
import type { LedgerEvent } from "@/lib/pos/schemas";
import type { TillPoll } from "@/lib/pos/till-poll";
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

/** Of a page opened without a network: when its data was read, on this device's clock. */
function copyMadeAt({ server_time }: TillPoll): number | undefined {
  const copy = copyOf(server_time);
  return copy?.asked;
}

export interface LiveCatalog extends LiveCatalogSnapshot {
  /** Applies a ledger row this till just wrote (deduplicated by ledger id against Realtime and snapshots). */
  applyLedger: (event: LedgerEvent) => void;
  /** A poll that starts now, or right after the one on its way. */
  refresh: () => Promise<void>;
}

/** When the poll on its way was asked for: there is never a second one beside it. */
let asked: ClockMark | undefined;

/** Every poll sets the till's clock right, and tells the outbox which of its entries the day now has. */
const OUTBOX_POLLS: PollListener = {
  words: (shopId) => getBrowserOutbox().pollWords(shopId),
  started: () => {
    asked = getBrowserOutbox().clock.mark();
    return getBrowserOutbox().pollStarted();
  },
  arrived: (started, poll) => {
    getBrowserOutbox().clock.observe(poll.server_time, asked);
    getBrowserOutbox().pollArrived(started, poll.closing != null);
  },
};

/**
 * Products, per-shop stock and transfer requests, seeded from the server render
 * and kept live with Supabase Realtime plus periodic reconciliation. `day`: the owner's, see LiveCatalogDeps.
 */
export function useLiveCatalog(initial: TillPoll, shopId: ShopId, day?: string): LiveCatalog {
  const [store] = useState(
    () =>
      new LiveCatalogStore(initial, {
        getClient: browserClientOrNull,
        realtimeAvailable,
        shopId,
        day,
        polls: OUTBOX_POLLS,
        drawnAt: copyMadeAt(initial),
        shopTime: () => getBrowserOutbox().clock.now().getTime(),
      }),
  );
  // The store is seeded from server props, so the server snapshot is the same object.
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  useEffect(() => {
    store.start();
    return store.stop;
  }, [store]);

  return { ...snapshot, applyLedger: store.applyLedger, refresh: store.refresh };
}
