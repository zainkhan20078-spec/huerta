"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { RecordSaleRequest } from "@/lib/contracts";
import { log } from "@/lib/log";
import { getBrowserSaleQueue, INITIAL_QUEUE_SNAPSHOT, type FlushResult, type SaleQueueSnapshot } from "@/lib/offline/sale-queue";
import { queuePill, type QueuePill } from "@/lib/offline/sync-status";
import type { FailedSale } from "@/lib/offline/sale-store";

const FLUSH_INTERVAL_MS = 15_000;

function subscribeQueue(listener: () => void): () => void {
  return getBrowserSaleQueue().subscribe(listener);
}
function getQueueSnapshot(): SaleQueueSnapshot {
  return getBrowserSaleQueue().getSnapshot();
}
function getServerQueueSnapshot(): SaleQueueSnapshot {
  return INITIAL_QUEUE_SNAPSHOT;
}

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}
function getOnline(): boolean {
  return navigator.onLine;
}
function getServerOnline(): boolean {
  return true;
}

/** navigator.onLine, kept current (true while rendering on the server). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, getOnline, getServerOnline);
}

// Stable module-level commands (the queue is a per-tab singleton).
const enqueueSale = (request: RecordSaleRequest): Promise<void> => getBrowserSaleQueue().enqueue(request);
const flushSoon = (): Promise<FlushResult> => getBrowserSaleQueue().flush();
const listFailedSales = (): Promise<FailedSale[]> => getBrowserSaleQueue().listFailed();
const retryFailedSale = (saleId: string): Promise<FlushResult> => getBrowserSaleQueue().retryFailed(saleId);
const discardFailedSale = (saleId: string): Promise<void> => getBrowserSaleQueue().discardFailed(saleId);

export interface SaleQueueApi extends SaleQueueSnapshot {
  online: boolean;
  pill: QueuePill;
  /** Durable write; resolves only once the sale is stored on this device. */
  enqueue: (request: RecordSaleRequest) => Promise<void>;
  /** Respects the backoff window (after a checkout). */
  flush: () => Promise<FlushResult>;
  listFailed: () => Promise<FailedSale[]>;
  retryFailed: (saleId: string) => Promise<FlushResult>;
  discardFailed: (saleId: string) => Promise<void>;
}

/**
 * Offline sale queue for the POS. Delivery is attempted on mount, when the
 * browser comes back online, when the tab becomes visible and every 15 s
 * (plus the queue's own exponential backoff retries).
 *
 * The mount attempt is forced (queue.resume()): the till remounts right after
 * the PIN is re-entered from the "Sesión caducada" pill (a client-side
 * navigation that keeps the queue singleton and its auth error), which is
 * exactly when delivery must start again.
 */
export function useSaleQueue(): SaleQueueApi {
  const snapshot = useSyncExternalStore(subscribeQueue, getQueueSnapshot, getServerQueueSnapshot);
  const online = useOnline();

  useEffect(() => {
    const queue = getBrowserSaleQueue();
    const flush = (force: boolean) => {
      void queue.flush({ force });
    };
    queue.resume().catch((err: unknown) => log.warn("pos.sale_queue.resume_failed", {}, err));
    const onOnline = () => flush(true);
    const onVisibility = () => {
      if (document.visibilityState === "visible") flush(false);
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = setInterval(() => flush(false), FLUSH_INTERVAL_MS);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(timer);
    };
  }, []);

  return {
    ...snapshot,
    online,
    pill: queuePill(snapshot, online),
    enqueue: enqueueSale,
    flush: flushSoon,
    listFailed: listFailedSales,
    retryFailed: retryFailedSale,
    discardFailed: discardFailedSale,
  };
}
