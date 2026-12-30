import { z } from "zod";
import { SHOP_IDS, type RecordSaleRequest } from "@/lib/contracts";
import { log } from "@/lib/log";
import { sumEur } from "@/lib/money";
import { saleItemTotal } from "@/lib/pos/sale-items";
import { movedSince } from "./clock-moved";
import type { QueuedSale } from "./sale-store";

/**
 * What this tablet has charged in the last two days. The sale queue forgets a sale once it is delivered,
 * so its amount is written down then ("Cobrar" itself writes nothing more); the ones still here are in
 * the queue. A sale can be in both for a moment, or after a crash between the two: its id counts once.
 *
 * Every time is the tablet's own clock, as in sold_at; asked about after somebody has moved it, as the clock of now.
 */

const KEEP_MS = 2 * 24 * 60 * 60_000;

const ChargedSaleSchema = z.object({ id: z.string(), at: z.number(), total: z.number(), cash: z.boolean(), bizum: z.boolean().optional() });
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
  add(sale: RecordSaleRequest): void {
    const entry = entryOf(sale);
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

  ids(shopId: number): string[] {
    return [...this.read(shopId).map((s) => s.id), ...this.unsaved.keys()];
  }

  /** Charged at `time` or later in that shop; `unsent` is what the sale queue still has, on the clock of now. */
  since(shopId: number, time: Date, unsent: readonly QueuedSale[]): Charged {
    const sales = new Map<string, ChargedSale>();
    const own = [...this.read(shopId), ...[...this.unsaved.values()].flatMap(({ shop, sale }) => (shop === shopId ? [sale] : []))];
    for (const sale of own) sales.set(sale.id, { ...sale, at: sale.at + movedSince(sale.id) });
    for (const { request } of unsent) if (request.shop_id === shopId) sales.set(request.sale_id, entryOf(request));
    const charged = [...sales.values()].filter((s) => s.at >= time.getTime());
    return { count: charged.length, total: sumEur(charged.map((s) => s.total)), cash: sumEur(charged.filter((s) => s.cash).map((s) => s.total)), bizum: sumEur(charged.filter((s) => s.bizum).map((s) => s.total)) };
  }
}

/** Every sale there is a note of, whichever shop's. */
export function chargedIds(): string[] {
  return SHOP_IDS.flatMap((shop) => browserLog.ids(shop));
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
  browserLog.add(sale.request);
}

export function chargedSince(shopId: number, time: Date, unsent: readonly QueuedSale[]): Charged {
  return browserLog.since(shopId, time, unsent);
}
