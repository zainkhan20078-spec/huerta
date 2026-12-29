import { PurchaseOrderSchema, type PurchaseOrder } from "@/lib/buying";
import { log } from "@/lib/log";
import { KEPT_ORDER_PREFIX } from "./copy";

/**
 * The server's last answer to "Tu pedido", by day. At the market a change can arrive and the signal go before the page is
 * stored again: opened from the older copy, the list would show the figure of before.
 */

const KEPT_DAYS = 3;

export function keepOrder(day: string, order: PurchaseOrder): void {
  try {
    const storage = window.localStorage;
    storage.setItem(KEPT_ORDER_PREFIX + day, JSON.stringify(order));
    const days = Object.keys(storage).filter((key) => key.startsWith(KEPT_ORDER_PREFIX));
    for (const old of days.sort().slice(0, -KEPT_DAYS)) storage.removeItem(old);
  } catch (err) {
    log.warn("offline_pages.order_not_kept", { day }, err);
  }
}

const read = new Map<string, { raw: string | null; order: PurchaseOrder | null }>();

/** The same text gives the same object, as useSyncExternalStore requires. */
export function keptOrder(day: string): PurchaseOrder | null {
  try {
    const raw = window.localStorage.getItem(KEPT_ORDER_PREFIX + day);
    const known = read.get(day);
    if (known && known.raw === raw) return known.order;
    const order = raw === null ? null : (PurchaseOrderSchema.safeParse(JSON.parse(raw)).data ?? null);
    read.set(day, { raw, order });
    return order;
  } catch (err) {
    log.warn("offline_pages.kept_order_unreadable", { day }, err);
    return null;
  }
}
