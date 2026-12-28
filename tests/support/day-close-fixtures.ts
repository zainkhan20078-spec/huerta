import { randomUUID } from "node:crypto";
import { lineTotal, sumEur } from "@/lib/money";
import type { PaymentMethod } from "@/lib/contracts";
import { one, type Db } from "../sql/helpers";

/**
 * Rows written with a chosen time, the way the app's RPCs write them, so tests can use any day
 * (record_sale refuses sales older than 30 days and stamps the ledger with now()).
 */

export interface FixtureSale {
  shop: number;
  /** Time of the sale (till time). */
  at: string;
  /** When the server got it: now for an online till, later for an offline one. */
  received?: string;
  payment?: PaymentMethod;
  items: ReadonlyArray<{ product: string; grams: number; price?: number }>;
}

export async function insertSale(db: Db, sale: FixtureSale): Promise<string> {
  const id = randomUUID();
  const items = sale.items.map((i) => ({ ...i, price: i.price ?? 2, total: lineTotal(i.grams, i.price ?? 2) }));
  const received = sale.received ?? sale.at;
  await db.query(
    `insert into public.sales (id, shop_id, total_amount, payment_method, created_at, received_at)
     values ($1, $2, $3, $4::public.payment_method, $5, $6)`,
    [id, sale.shop, sumEur(items.map((i) => i.total)), sale.payment ?? "cash", sale.at, received],
  );
  for (const item of items) {
    const line = await one<{ id: string }>(
      db,
      `insert into public.sale_items (sale_id, product_id, grams_sold, price_per_kg_snapshot, line_total, created_at)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [id, item.product, item.grams, item.price, item.total, sale.at],
    );
    await insertMovement(db, { shop: sale.shop, product: item.product, grams: -item.grams, type: "sale", at: received, ref: line.id });
  }
  return id;
}

export interface FixtureMovement {
  shop: number;
  product: string;
  /** Signed, as the ledger stores it. */
  grams: number;
  type: string;
  at: string;
  ref?: string;
}

export async function insertMovement(db: Db, m: FixtureMovement): Promise<void> {
  await db.query(
    `insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at)
     values ($1, $2, $3, $4::public.movement_type, $5, $6)`,
    [m.shop, m.product, m.grams, m.type, m.ref ?? randomUUID(), m.at],
  );
}
