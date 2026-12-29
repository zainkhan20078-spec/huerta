import { expect, it } from "vitest";
import type { Entry } from "@/lib/offline/outbox";
import { lessWaiting } from "@/lib/pos/waiting-stock";
import { PRODUCT, saleOf, uuid } from "../support/till-world";

const queued = (n: number, more: object = {}) => ({ sale_id: uuid(n), request: { ...saleOf(n), ...more }, enqueued_at: "", attempts: 0, last_error: null });
const binned = (state: Entry["state"], grams: number, shop_id: 1 | 2 = 1): Entry => ({
  id: uuid(grams),
  seq: grams,
  state,
  attempts: 0,
  label: { title: "", detail: "" },
  event: { event_id: uuid(grams), shop_id, day: "2026-12-28", occurred_at: "2026-12-28T12:00:00.000Z", kind: "waste", payload: { product_id: PRODUCT, grams, entry: "typed" } },
});

it("takes off the sales and the waste that are still on the tablet, of that product and shop, and nothing twice", () => {
  const row = { shop_id: 1 as const, product_id: PRODUCT, remaining_grams: 5_000, remaining_crates: 0.5 };
  const sales = [queued(1), queued(2, { shop_id: 2 }), queued(3, { items: [{ product_id: uuid(8), grams_sold: 900, price_per_kg: 1 }] })];
  // What was delivered is in the stock already (applyLedger, or the poll).
  const entries = [binned("held", 100), binned("pending", 200), binned("refused", 300), binned("delivered", 400), binned("pending", 500, 2)];
  expect(lessWaiting(row, { sales, entries })).toEqual({ ...row, remaining_grams: 5_000 - 1_000 - 600 });
  expect(lessWaiting(row, { sales: [], entries: [] })).toEqual(row);
});

it("goods by unit are counted in units", () => {
  const row = { shop_id: 1 as const, product_id: PRODUCT, remaining_units: 12 };
  const sale = queued(1, { items: [{ product_id: PRODUCT, units_sold: 2, unit_price: 1.5 }] });
  expect(lessWaiting(row, { sales: [sale], entries: [] })).toEqual({ ...row, remaining_units: 10 });
});
