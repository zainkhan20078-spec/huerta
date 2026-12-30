import { z } from "zod";
import type { ShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import { StoredEntrySchema, type StoredEntry } from "@/lib/offline/outbox-store";

/**
 * What the till's outbox has delivered since its page was stored: money, waste, counts, totals, closings, prices. The
 * outbox forgets an entry once a poll has it; a till opened from an older copy would then say "Hoy no se ha sacado ni
 * metido dinero", and somebody would note it again.
 *
 * Deliveries are numbered, and a copy knows the number at which it was asked for: no clock has a say in which of them
 * the copy has already.
 */

export const KEPT_EVENTS_KEY = "huerta.copy-events";

const DeliverySchema = z.object({ no: z.number().int(), entry: StoredEntrySchema, result: z.unknown() });
const KeptSchema = z.object({
  /** The number of the last delivery, kept or not. */
  last: z.number().int(),
  /** One that this version cannot read is left out by itself: it must not take the others with it. */
  list: z.array(z.unknown()).transform((list) => list.flatMap((one) => DeliverySchema.safeParse(one).data ?? [])),
});
type Kept = z.output<typeof KeptSchema>;

function read(): Kept {
  const raw = window.localStorage.getItem(KEPT_EVENTS_KEY);
  return raw === null ? { last: 0, list: [] } : KeptSchema.parse(JSON.parse(raw));
}

const write = (kept: Kept) => window.localStorage.setItem(KEPT_EVENTS_KEY, JSON.stringify(kept));

/** The number of the last delivery. Throws when it cannot be read: then no page may be stored. */
export const deliveredSoFar = (): number => read().last;

/** false: it could not be kept, and a copy older than this delivery must not be opened. */
export function keepDelivered(entry: StoredEntry, result: unknown): boolean {
  try {
    const kept = read();
    if (kept.list.some((k) => k.entry.id === entry.id)) return true;
    write({ last: kept.last + 1, list: [...kept.list, { no: kept.last + 1, entry, result }] });
    return true;
  } catch (err) {
    log.warn("offline_pages.delivery_not_kept", { kind: entry.event.kind }, err);
    return false;
  }
}

/** What a page asked for after delivery `no` does not have. */
export function deliveredAfter(no: number): { entry: StoredEntry; result: unknown }[] {
  try {
    return read().list.filter((k) => k.no > no);
  } catch (err) {
    log.warn("offline_pages.deliveries_unreadable", {}, err);
    return [];
  }
}

/** A page of that shop with everything up to delivery `no` has been stored. */
export function dropDelivered(shopId: ShopId, no: number): void {
  try {
    const kept = read();
    const list = kept.list.filter((k) => k.no > no || k.entry.event.shop_id !== shopId);
    if (list.length !== kept.list.length) write({ ...kept, list });
  } catch (err) {
    log.warn("offline_pages.deliveries_not_dropped", {}, err);
  }
}
