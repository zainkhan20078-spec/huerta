import { describe, expect, it } from "vitest";
import { cookieValues, VISITOR_COOKIES, VisitorCodec, type Change } from "@/lib/public-demo/visitor";

/** The cookie that holds a visitor's changes: compact, signed, and never full for good. */

const PRODUCTS = Array.from({ length: 142 }, () => crypto.randomUUID());
const codec = new VisitorCodec("secret of this build", PRODUCTS);
const roll = (n: number) => Math.floor(Math.random() * n);

const sale = (n: number, lines = 3): Change => ({
  rpc: "record_sale",
  n,
  at: 1_800_000_000_000 + n * 41_000,
  args: {
    p_sale_id: crypto.randomUUID(),
    p_shop_id: 1 + roll(3),
    p_payment_method: ["cash", "card", "bizum"][roll(3)],
    p_items: Array.from({ length: lines }, () => ({ product_id: PRODUCTS[roll(PRODUCTS.length)], grams_sold: 5 * (20 + roll(400)), price_per_kg: (95 + roll(900)) / 100 })),
    p_sold_at: new Date(1_800_000_000_000 + n * 41_000).toISOString(),
    p_device_id: "7b1f6a52-3c1e-4d0a-9f55-0d3f5b0f7a11",
  },
});
const approve = (n: number): Change => ({ rpc: "approve_stock_transfer", n, at: n, args: { transfer_id: crypto.randomUUID() } });

describe("a visitor's cookie", () => {
  it("gives back exactly what was put in, in two cookies at most", () => {
    const changes = [approve(1), ...Array.from({ length: 60 }, (_, i) => sale(i + 2))];
    const fitted = codec.fit(changes)!;
    expect(codec.decode(fitted.text)).toEqual(changes);
    const values = cookieValues(fitted.text);
    expect(values).toHaveLength(VISITOR_COOKIES.length);
    expect(values.join("")).toBe(fitted.text);
    expect(Math.max(...values.map((v) => v.length))).toBeLessThanOrEqual(3_800);
  });

  it("holds about eighty ordinary sales, then forgets the oldest ones and keeps the rest", () => {
    let changes: Change[] = [approve(1)];
    let most = 0;
    for (let n = 2; n < 180; n++) {
      changes = codec.fit([...changes, sale(n)])!.changes;
      most = Math.max(most, changes.length - 1);
    }
    expect(most).toBeGreaterThanOrEqual(75);
    expect(changes[0].rpc).toBe("approve_stock_transfer");
    expect(changes.at(-1)!.n).toBe(179);
    const numbers = changes.slice(1).map((c) => c.n);
    expect(numbers).toEqual(numbers.map((_, i) => 180 - numbers.length + i)); // the newest, none missing between them
  });

  it("refuses only a single change that would not fit on its own", () => {
    const huge: Change = { rpc: "ingest_parsed_invoice", n: 9, at: 1, args: { p_payload: Array.from({ length: 400 }, () => crypto.randomUUID()) } };
    expect(codec.fit([sale(1), huge])).toBeNull();
    expect(codec.fit([sale(1), sale(2, 200)])).not.toBeNull();
  });

  it("is nothing at all when it was edited, or comes from another deployment", () => {
    const { text } = codec.fit([sale(1)])!;
    expect(codec.decode("")).toEqual([]);
    expect(codec.decode("rubbish")).toEqual([]);
    expect(codec.decode(text.slice(0, -1) + (text.endsWith("A") ? "B" : "A"))).toEqual([]);
    expect(new VisitorCodec("secret of the next build", PRODUCTS).decode(text)).toEqual([]);
  });
});
