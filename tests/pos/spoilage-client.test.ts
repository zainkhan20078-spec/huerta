import { describe, expect, it } from "vitest";
import { applyLedgerToCatalog, catalogFromSnapshot, stockGrams } from "@/lib/pos/catalog";
import { SpoilageRequestSchema, SpoilageResponseSchema } from "@/lib/pos/schemas";
import { spoilageLedgerEvent } from "@/lib/pos/spoilage-client";

const EVENT = "5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e";
const PRODUCT = "4b6f2c1e-8d3a-4f5b-9c7d-1e2f3a4b5c6d";
const INPUT = { event_id: EVENT, shop_id: 1, product_id: PRODUCT, grams: 1250 } as const;

describe("SpoilageRequestSchema / SpoilageResponseSchema", () => {
  it("accepts 1..100 000 g, trims the note and caps it at 200 characters", () => {
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, grams: 1 }).success).toBe(true);
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, grams: 100_000 }).success).toBe(true);
    for (const grams of [0, -5, 100_001, 1.5]) expect(SpoilageRequestSchema.safeParse({ ...INPUT, grams }).success).toBe(false);
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, event_id: "nope" }).success).toBe(false);
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, shop_id: 4 }).success).toBe(false);
    expect(SpoilageRequestSchema.parse({ ...INPUT, note: "  podrida  " }).note).toBe("podrida");
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, note: "x".repeat(200) }).success).toBe(true);
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, note: "x".repeat(201) }).success).toBe(false);
  });

  it("parses the RPC jsonb (bigints may arrive as strings; the balance may be negative)", () => {
    expect(SpoilageResponseSchema.parse({ ledger_id: "9007", duplicate: false, remaining_grams: "-250" })).toEqual({ ledger_id: 9007, duplicate: false, remaining_grams: -250 });
    expect(SpoilageResponseSchema.safeParse({ ledger_id: 0, duplicate: false, remaining_grams: 1 }).success).toBe(false);
  });
});

describe("merma helpers", () => {
  it("builds the ledger row to apply locally; the Realtime INSERT with the same id is then ignored", () => {
    const event = spoilageLedgerEvent(INPUT, { ledger_id: 101, duplicate: false, remaining_grams: 8750 });
    expect(event).toEqual({ id: 101, shop_id: 1, product_id: PRODUCT, grams_delta: -1250 });

    let s = catalogFromSnapshot({ products: [], inventory: [{ shop_id: 1, product_id: PRODUCT, remaining_grams: 10_000, remaining_crates: 1 }], max_ledger_id: 100, transfers: [] });
    s = applyLedgerToCatalog(s, event);
    expect(stockGrams(s.inventory, 1, PRODUCT)).toBe(8_750);
    expect(applyLedgerToCatalog(s, event)).toBe(s); // Realtime redelivery / duplicate replay
  });
});
