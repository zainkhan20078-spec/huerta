import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/pos/inventory/route";
import { POST } from "@/app/api/pos/sales/route";
import { InventoryRowSchema, ProductSchema } from "@/lib/contracts";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase, type FakeResult } from "../support/fake-supabase";
import { asOwner, asStaff, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

/**
 * Goods sold by unit reach the database before every till can read them. What is already open in a
 * shop must keep selling: it gets the poll it understands, and its tickets are still taken.
 */

const TOMATO = "11111111-1111-4111-8111-111111111111";
const COLA = "44444444-4444-4444-8444-444444444444";
const product = (id: string, name: string, category_bracket: string) => ({
  id, name, category_bracket, image_url: null, default_crate_weight_grams: 10_000, current_retail_price_per_kg: category_bracket === "Envasados" ? 0 : 2.49,
  is_promo: false, is_active: true, updated_at: "2026-12-16T08:00:00.000Z",
});

let answers: { products: unknown[]; rows: unknown[] };
let fake: ReturnType<typeof createFakeSupabase>;

beforeEach(() => {
  resetRequest();
  vi.useFakeTimers({ now: new Date("2026-12-28T12:00:00Z"), toFake: ["Date"] });
  const saved: FakeResult = { data: { sale_id: TOMATO, total_amount: 4.3, duplicate: false }, error: null };
  fake = createFakeSupabase({
    query: (call) => ({ data: call.table === "products" ? answers.products : [], error: null }),
    rpc: (call) => (call.fn === "record_sale" ? saved : { data: { max_ledger_id: 7, rows: answers.rows }, error: null }),
  });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  answers = {
    products: [product(COLA, "Refresco Demo", "Envasados"), product(TOMATO, "Tomate", "Hortaliza")],
    rows: [{ shop_id: 1, product_id: TOMATO, remaining_grams: 12_340, remaining_crates: 1.2, basis: "count", counted_at: "2026-12-27T20:30:00Z", counted_grams: 12_340 }, { shop_id: 1, product_id: COLA, remaining_units: 36 }],
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the tills' poll", () => {
  it("leaves out goods by unit, which a page opened earlier cannot read, and keeps everything else", async () => {
    await asOwner();
    const res = await GET(new Request("http://localhost/api/pos/inventory"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { products: { id: string }[]; inventory: { product_id: string }[] };
    expect(body.products.map((p) => p.id)).toEqual([TOMATO]);
    expect(body.inventory.map((r) => r.product_id)).toEqual([TOMATO]);
    // The last count travels with the row; a page that does not know it ignores it.
    expect(InventoryRowSchema.parse(body.inventory[0])).toMatchObject({ basis: "count", counted_grams: 12_340 });
  });

  it("reads a product by unit, for the till that will ask for it", () => {
    const cola = ProductSchema.parse({ ...product(COLA, "Refresco Demo", "Envasados"), sold_by: "unit", units_per_case: 12, unit_price: "1.50", offer_units: 2, offer_price: 2.8 });
    expect(cola).toMatchObject({ sold_by: "unit", unit_price: 1.5, offer_price: 2.8 });
    expect(ProductSchema.parse(product(TOMATO, "Tomate", "Hortaliza")).sold_by).toBeUndefined(); // = by weight, as always
  });
});

describe("a sale", () => {
  const ticket = (o: object = {}) => ({ sale_id: TOMATO, shop_id: 1, payment_method: "cash", items: [{ product_id: TOMATO, grams_sold: 500, price_per_kg: 2 }], sold_at: "2026-12-28T11:50:00.000Z", ...o });
  const send = async (body: object) => {
    await asStaff(1);
    return POST(new Request("http://localhost/api/pos/sales", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  };
  const sent = () => fake.rpcCalls[0].args as { p_items: unknown; p_sold_at: string };

  it("may carry units and the offer they were charged with, beside weighed lines", async () => {
    const items = [{ product_id: TOMATO, grams_sold: 500, price_per_kg: 2 }, { product_id: COLA, units_sold: 3, unit_price: 1.5, offer_units: 2, offer_price: 2.8 }];
    expect((await send(ticket({ items: items.map((i) => ({ ...i, note: "dropped" })) }))).status).toBe(200);
    expect(sent().p_items).toEqual(items);
    fake.rpcCalls.length = 0;
    // Half an offer is refused before it reaches the database.
    expect((await send(ticket({ items: [{ product_id: COLA, units_sold: 3, unit_price: 1.5, offer_units: 2 }] }))).status).toBe(400);
    expect(fake.rpcCalls).toEqual([]);
  });

  it("from a tablet three hours slow is dated right; without sent_at, or with a right clock, as it says", async () => {
    await send(ticket({ sold_at: "2026-12-28T08:50:00.000Z", sent_at: "2026-12-28T09:00:00.000Z" }));
    expect(sent().p_sold_at).toBe("2026-12-28T11:50:00.000Z");
    for (const extra of [{}, { sent_at: "2026-12-28T11:59:00.000Z" }]) {
      fake.rpcCalls.length = 0;
      await send(ticket(extra));
      expect(sent().p_sold_at).toBe("2026-12-28T11:50:00.000Z");
    }
  });
});
