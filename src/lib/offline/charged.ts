import { z } from "zod";
import type { RecordSaleRequest } from "@/lib/contracts";
import { log } from "@/lib/log";
import { sumEur } from "@/lib/money";
import { saleItemTotal } from "@/lib/pos/sale-items";
import type { QueuedSale } from "./sale-store";
import { getBrowserClock } from "./till-clock";

/**
 * What this tablet has charged in the last two days. The sale queue forgets a sale once it is delivered,
 * so its amount is written down then ("Cobrar" itself writes nothing more); the ones still here are in
 * the queue. A sale can be in both for a moment, or after a crash between the two: its id counts once.
 *
 * Every time is the tablet's own clock, as in sold_at, with its error where that was certain (till-clock.ts).
 */

const KEEP_MS = 2 * 24 * 60 * 60_000;

const ChargedSaleSchema = z.object({ id: z.string(), at: z.number(), total: z.number(), cash: z.boolean(), bizum: z.boolean().optional(), clock_error: z.number().optional() });
type ChargedSale = z.infer<typeof ChargedSaleSchema>;
const LogSchema = z.array(ChargedSaleSchema);

export interface Charged {
  count: number;
  total: number;
  cash: number;
  bizum: number;
}

export function chargedKey(shopId: number): string {
  return `huerta.charged.${shopId}`;
}

function entryOf(sale: RecordSaleRequest): ChargedSale {
  return { id: sale.sale_id, at: Date.parse(sale.sold_at), total: sumEur(sale.items.map(saleItemTotal)), cash: sale.payment_method === "cash", bizum: sale.payment_method === "bizum" };
}

export class ChargedLog {
  /** What the browser would not store: good until the page is closed. */
  private readonly unsaved = new Map<string, { shop: number; sale: ChargedSale }>();

  constructor(
    private readonly storage: () => Storage | null,
    private readonly now: () => number = Date.now,
  ) {}

  private read(shopId: number): ChargedSale[] {
    try {
      const raw = this.storage()?.getItem(chargedKey(shopId));
      return raw ? LogSchema.parse(JSON.parse(raw)) : [];
    } catch (err) {
      log.warn("pos.charged.unreadable", { shop_id: shopId }, err);
      return [];
    }
  }

  /** Never throws: the sale is delivered, whatever happens to this note. */
  add(sale: RecordSaleRequest, clock_error?: number): void {
    const entry: ChargedSale = { ...entryOf(sale), ...(clock_error === undefined ? {} : { clock_error }) };
    const since = this.now() - KEEP_MS;
    const kept = this.read(sale.shop_id).filter((s) => s.id !== entry.id && s.at >= since);
    try {
      const storage = this.storage();
      if (storage === null) throw new Error("no localStorage");
      storage.setItem(chargedKey(sale.shop_id), JSON.stringify([...kept, entry]));
    } catch (err) {
      this.unsaved.set(entry.id, { shop: sale.shop_id, sale: entry });
      log.warn("pos.charged.not_stored", { shop_id: sale.shop_id }, err);
    }
  }

  /** Charged at `time` or later in that shop, by the clock of now; `unsent` is what the sale queue still has. */
  since(shopId: number, time: Date, unsent: readonly QueuedSale[], toNow: (error: number | undefined) => number = () => 0): Charged {
    const sales = new Map<string, ChargedSale>();
    for (const sale of this.read(shopId)) sales.set(sale.id, sale);
    for (const { shop, sale } of this.unsaved.values()) if (shop === shopId) sales.set(sale.id, sale);
    for (const { request } of unsent) if (request.shop_id === shopId) sales.set(request.sale_id, entryOf(request));
    const charged = [...sales.values()].filter((s) => s.at + toNow(s.clock_error) >= time.getTime());
    return { count: charged.length, total: sumEur(charged.map((s) => s.total)), cash: sumEur(charged.filter((s) => s.cash).map((s) => s.total)), bizum: sumEur(charged.filter((s) => s.bizum).map((s) => s.total)) };
  }
}

/** localStorage, or null where the browser refuses it. */
export function localStorageOrNull(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const browserLog = new ChargedLog(localStorageOrNull);

export function logCharged(sale: QueuedSale): void {
  browserLog.add(sale.request, sale.clock_error);
}

export function chargedSince(shopId: number, time: Date, unsent: readonly QueuedSale[]): Charged {
  return browserLog.since(shopId, time, unsent, (error) => getBrowserClock().toNow(error));
}
