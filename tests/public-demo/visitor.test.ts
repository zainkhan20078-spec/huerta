import { createHmac } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { cookieValues, VISITOR_COOKIES, VisitorCodec, type Change } from "@/lib/public-demo/visitor";

/** The cookie that holds a visitor's changes: compact, signed, and never full for good. */

const PRODUCTS = Array.from({ length: 142 }, () => crypto.randomUUID());
const SECRET = "secret of this build";
const codec = new VisitorCodec(SECRET, PRODUCTS);
/** A cookie this server really signed, whatever is in it. */
const signed = (payload: string) => createHmac("sha256", SECRET).update(payload).digest("base64url").slice(0, 22) + payload;
const packed = (text: string) => signed(deflateRawSync(text).toString("base64url"));
const roll = (n: number) => Math.floor(Math.random() * n);
const at = (n: number) => 1_800_000_000_000 + n * 41_000;

const sale = (n: number, lines = 3): Change => ({
  rpc: "record_sale",
  at: at(n),
  args: {
    p_sale_id: crypto.randomUUID(),
    p_shop_id: 1 + roll(3),
    p_payment_method: ["cash", "card", "bizum"][roll(3)],
    p_items: Array.from({ length: lines }, () => ({ product_id: PRODUCTS[roll(PRODUCTS.length)], grams_sold: 5 * (20 + roll(400)), price_per_kg: (95 + roll(900)) / 100 })),
    p_sold_at: new Date(at(n)).toISOString(),
    p_device_id: "7b1f6a52-3c1e-4d0a-9f55-0d3f5b0f7a11",
  },
});
const approve = (n: number): Change => ({ rpc: "approve_stock_transfer", at: at(n), args: { transfer_id: crypto.randomUUID() } });

describe("a visitor's cookie", () => {
  it("gives back exactly what was put in, in two cookies at most", () => {
    const changes = [approve(1), ...Array.from({ length: 40 }, (_, i) => sale(i + 2))];
    const fitted = codec.fit(changes)!;
    expect(codec.decode(fitted.text)).toEqual(changes);
    const values = cookieValues(fitted.text);
    expect(values).toHaveLength(VISITOR_COOKIES.length);
    expect(values.join("")).toBe(fitted.text);
    expect(Math.max(...values.map((v) => v.length))).toBeLessThanOrEqual(3_800);
  });

  it("holds about fifty ordinary sales, then forgets the oldest ones and keeps the rest", () => {
    let changes: Change[] = [approve(1)];
    let most = 0;
    for (let n = 2; n < 180; n++) {
      changes = codec.fit([...changes, sale(n)])!.changes;
      most = Math.max(most, changes.length - 1);
    }
    expect(most).toBeGreaterThanOrEqual(45);
    expect(changes[0].rpc).toBe("approve_stock_transfer");
    const kept = changes.slice(1).map((c) => c.at);
    expect(kept).toEqual(kept.map((_, i) => at(180 - kept.length + i))); // the newest, none missing between them
  });

  it("refuses only a single change that would not fit on its own", () => {
    const huge: Change = { rpc: "ingest_parsed_invoice", at: at(9), args: { p_payload: Array.from({ length: 400 }, () => crypto.randomUUID()) } };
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

  it("can always be read again, whatever alphabet the visitor writes in", () => {
    // "€" is one character and three bytes: the review filled a list that was signed but could not be read.
    let changes: Change[] = [];
    for (let n = 1; n <= 120; n++) {
      const crates: Change = { rpc: "record_unloading_event", at: at(n), args: { p_invoice_line_id: crypto.randomUUID(), p_shop_id: 1, p_confirmed_crates: 1, p_photo_url: "€".repeat(1024) } };
      const next = codec.fit([...changes, crates]);
      if (next === null) break;
      changes = next.changes;
      expect([n, codec.decode(next.text).length]).toEqual([n, changes.length]);
    }
    expect(changes.length).toBeGreaterThan(10);
  });

  it("is no changes at all when it was signed but cannot be read", () => {
    const unreadable = {
      "not compressed": signed(Buffer.from("rubbish, but signed").toString("base64url")),
      "not JSON": packed("[[0,"),
      "another shape": packed(JSON.stringify([["record_sale", "yesterday"]])),
      "an unknown function": packed(JSON.stringify([[99, at(1), {}]])),
      "far too long": packed(JSON.stringify([[0, at(1), { p_note: "x".repeat(2_000_000) }]])),
    };
    for (const [what, text] of Object.entries(unreadable)) expect([what, codec.decode(text)]).toEqual([what, []]);
  });

  it("never holds more than a server can apply in a moment", () => {
    // Forty tickets of 200 equal lines compress to almost nothing, but are 8 000 lines to write.
    let changes: Change[] = [];
    const line = { product_id: PRODUCTS[0], grams_sold: 5, price_per_kg: 1.5 };
    for (let n = 1; n <= 40; n++) changes = codec.fit([...changes, { ...sale(n), args: { ...sale(n).args, p_items: Array.from({ length: 200 }, () => line) } }])!.changes;
    const lines = changes.reduce((sum, change) => sum + (change.args.p_items as unknown[]).length, 0);
    expect(lines).toBeLessThanOrEqual(1_600);
    expect(changes.at(-1)!.at).toBe(at(40));
  });
});

describe("a visitor who notes a lot of waste and many counts", () => {
  const till = (n: number, kind: string, day: string, shop = 3): Change => ({
    rpc: "submit_till_event",
    at: at(n),
    args: { p_event: { event_id: crypto.randomUUID(), kind, shop_id: shop, day, occurred_at: new Date(at(n)).toISOString(), payload: { product_id: PRODUCTS[roll(PRODUCTS.length)], grams: 350, entry: "typed" } } },
  });
  const fill = (start: Change[], next: (n: number) => Change, from: number, to: number) => {
    let changes = start;
    for (let n = from; n < to; n++) {
      const fitted = codec.fit([...changes, next(n)]);
      expect([n, fitted !== null]).toEqual([n, true]);
      changes = fitted!.changes;
    }
    return changes;
  };
  const kinds = (changes: Change[]) => changes.map((c) => (c.args.p_event as { kind: string } | undefined)?.kind);

  it("is never full: the oldest waste and counts of an open day are forgotten, and sales go on", () => {
    const changes = fill([], (n) => till(n, n % 2 ? "waste" : "counts", "2027-01-05"), 1, 250);
    expect(codec.fit([...changes, sale(250)])).not.toBeNull();
    expect(changes.at(-1)!.at).toBe(at(249));
  });

  it("keeps the counts of an evening he has finished", () => {
    const counts = till(1, "counts", "2027-01-05");
    const finish = till(2, "day_finish", "2027-01-05");
    const changes = fill([counts, finish], (n) => till(n, "waste", "2027-01-06"), 3, 250);
    expect(changes.slice(0, 2)).toEqual([counts, finish]);
  });

  it("forgets the waste of a finished evening only when there is nothing else, and never its counts", () => {
    const start = [till(1, "counts", "2027-01-05"), till(2, "day_finish", "2027-01-05")];
    const changes = fill(start, (n) => till(n, "waste", "2027-01-05"), 3, 250);
    expect(changes.slice(0, 2)).toEqual(start);
    expect(kinds(fill(changes, sale, 250, 300)).filter((k) => k === "counts")).toHaveLength(1);
  });
});
