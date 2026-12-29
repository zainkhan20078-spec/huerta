"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { LiveCatalog } from "@/hooks/useLiveCatalog";
import { useOutbox } from "@/hooks/useOutbox";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import { closingDayAt } from "@/lib/closing/closing-day";
import type { ClosingInfo } from "@/lib/closing/types";
import type { Product, ShopId } from "@/lib/contracts";
import { copyOf, timeOfDrawing } from "@/lib/offline-pages/copy";
import { chargedSince, type Charged } from "@/lib/offline/charged";
import { getBrowserDrafts } from "@/lib/offline/drafts";
import { getBrowserOutbox, type Entry, type Outbox } from "@/lib/offline/outbox";
import { getBrowserSaleQueue } from "@/lib/offline/sale-queue";
import { TillClock } from "@/lib/offline/till-clock";
import { stockRowOf } from "@/lib/pos/catalog";
import { SpoilageResponseSchema, type LedgerEvent } from "@/lib/pos/schemas";
import { spoilageLedgerEvent } from "@/lib/pos/spoilage-client";
import { lessWaiting } from "@/lib/pos/waiting-stock";
import type { ScaleController } from "@/lib/scale/controller";
import type { StockRow } from "@/lib/stock";
import { sendLeftCounts } from "./closing/counts/send";

/** Everything a screen inside the till may use: const { outbox, clock, shop } = useTill(); */
export interface Till {
  shop: { id: ShopId; name: string };
  products: readonly Product[];
  scale: ScaleController;
  /** What time and which business day it is, also on a tablet whose clock is wrong. */
  clock: TillClock;
  outbox: Outbox;
  /** The owner's session, where this page was drawn in it: an answer that binds the shop says so. */
  ownerSession: string | undefined;
  /** The shop's evening as the last poll had it: null until the server has said. */
  closing: ClosingInfo | null;
  /** When the poll that brought `closing` was sent (tablet's clock, as chargedSince); null while there is none. */
  polledAt: number | null;
  /** The stock less what waits on this tablet: for "¿Seguro?", never for a screen. */
  rowOf(productId: string): StockRow | undefined;
  sales: SaleQueueApi;
  /** This tablet's own sales since `time` (its own clock), sent or not, also after a reload. */
  chargedSince(time: Date): Charged;
  /** A poll that starts now. */
  refresh(): Promise<void>;
  /** Sends the sales and the entries, then polls. true = nothing waits. */
  settle(): Promise<boolean>;
}

const TillContext = createContext<Till | null>(null);

export function useTill(): Till {
  const till = useContext(TillContext);
  if (till === null) throw new Error("useTill() works inside the till only");
  return till;
}

export interface TillProviderProps {
  shopId: ShopId;
  shopName: string;
  products: readonly Product[];
  scale: ScaleController;
  catalog: LiveCatalog;
  sales: SaleQueueApi;
  /** The server's time when it drew the page. */
  serverTime: string | undefined;
  ownerSession?: string;
  children: ReactNode;
}

/** A stock row older than this may have been taken back by a count: then only the poll knows. */
const FRESH_MS = 60_000;

/** The ledger row of a waste entry that has just arrived, if it can be taken off the stock at once. */
function ledgerRowOf({ event, result }: Entry, anyAge = false): LedgerEvent | null {
  const answer = SpoilageResponseSchema.safeParse(result);
  if (!answer.success || event.kind !== "waste" || event.payload.grams === undefined || (!anyAge && Date.now() - Date.parse(event.occurred_at) > FRESH_MS)) return null;
  return spoilageLedgerEvent({ shop_id: event.shop_id, product_id: event.payload.product_id, grams: event.payload.grams }, answer.data);
}

export function TillProvider({ shopId, shopName, products, scale, catalog, sales, serverTime, ownerSession, children }: TillProviderProps) {
  const outbox = useOutbox(shopId);
  const [clock] = useState(() => {
    const clock = typeof window === "undefined" ? new TillClock() : getBrowserOutbox().clock;
    clock.observe(timeOfDrawing(serverTime));
    return clock;
  });
  const { applyLedger, refresh, closing, polledAt, inventory, notCurrent } = catalog;

  useEffect(
    () =>
      getBrowserOutbox().listen({
        delivered: (entry) => {
          const row = ledgerRowOf(entry);
          if (row) applyLedger(row);
        },
        pollWanted: () => void refresh(),
      }),
    [applyLedger, refresh],
  );

  // Opened from a copy: the waste this tablet delivered after it was made is off the stock too, unless a count came later.
  useEffect(() => {
    if (copyOf(serverTime) === null) return;
    const entries = getBrowserOutbox().forShop(shopId).entries();
    const countedAfter = (seq: number, id: string) => entries.some((e) => e.seq > seq && e.event.kind === "counts" && e.event.payload.items.some((i) => i.product_id === id));
    for (const entry of entries) {
      if (entry.state !== "delivered" || entry.event.kind !== "waste" || countedAfter(entry.seq, entry.event.payload.product_id)) continue;
      const row = ledgerRowOf(entry, true);
      if (row) applyLedger(row);
    }
  }, [shopId, serverTime, applyLedger]);

  // A count tapped just before the tablet went dark for good: it goes at the next start.
  useEffect(() => {
    void sendLeftCounts(shopId, closingDayAt(clock.now()), getBrowserOutbox().forShop(shopId), getBrowserDrafts(), Date.now());
  }, [shopId, clock]);

  // With the network gone the page cannot be loaded again: the browser asks before it is closed or reloaded.
  const mustStay = outbox.unsent > 0 && (!sales.online || sales.offline || outbox.status.offline);
  useEffect(() => {
    if (!mustStay) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [mustStay]);

  const till = useMemo(
    (): Till => ({
      shop: { id: shopId, name: shopName },
      products,
      scale,
      clock,
      outbox,
      ownerSession,
      closing,
      polledAt,
      rowOf: (productId) => {
        const row = stockRowOf({ inventory, notCurrent }, shopId, productId);
        return row && lessWaiting(row, { sales: getBrowserSaleQueue().unsentSales(), entries: outbox.all() });
      },
      sales,
      chargedSince: (time) => chargedSince(shopId, time, getBrowserSaleQueue().unsentSales()),
      refresh,
      settle: async () => {
        const entries = getBrowserOutbox();
        await entries.releaseHeld();
        await getBrowserSaleQueue().flush({ force: true });
        await entries.run("force");
        await refresh();
        return entries.unsent() === 0;
      },
    }),
    [shopId, shopName, products, scale, clock, outbox, ownerSession, closing, polledAt, inventory, notCurrent, sales, refresh],
  );
  return <TillContext value={till}>{children}</TillContext>;
}
