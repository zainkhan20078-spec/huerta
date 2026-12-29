import { describe, expect, it } from "vitest";
import type { Product, StockTransfer } from "@/lib/contracts";
import {
  applyCatalogChange,
  applyLedgerEvent,
  applyLedgerToCatalog,
  catalogFromSnapshot,
  filterProducts,
  inventoryKey,
  shownStockOf,
  stockGrams,
  stockLevel,
  upsertProduct,
  upsertTransfer,
  type CatalogChange,
} from "@/lib/pos/catalog";
import type { LedgerEvent, PosInventoryResponse } from "@/lib/pos/schemas";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const T1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function product(id: string, name: string, patch: Partial<Product> = {}): Product {
  return {
    id,
    name,
    category_bracket: "Fruta",
    image_url: null,
    default_crate_weight_grams: 10_000,
    current_retail_price_per_kg: 2.99,
    is_promo: false,
    is_active: true,
    updated_at: "2026-12-16T08:00:00.000Z",
    ...patch,
  };
}

function transfer(patch: Partial<StockTransfer> = {}): StockTransfer {
  return {
    id: T1,
    from_shop_id: 3,
    to_shop_id: 1,
    product_id: A,
    crates_requested: 2,
    grams_amount: 20_000,
    status: "pending",
    requested_at: "2026-12-16T09:00:00.000Z",
    resolved_at: null,
    requested_by: "Caja Shop 1",
    resolution_note: null,
    ...patch,
  };
}

function ev(id: number, grams_delta: number, shop_id: 1 | 2 | 3 = 1, product_id = A): LedgerEvent {
  return { id, shop_id, product_id, grams_delta };
}

const snapshot: PosInventoryResponse = {
  products: [product(B, "Uva Blanca"), product(A, "Aguacate")],
  inventory: [
    { shop_id: 1, product_id: A, remaining_grams: 5_000, remaining_crates: 0.5 },
    { shop_id: 3, product_id: A, remaining_grams: 40_000, remaining_crates: 4 },
  ],
  max_ledger_id: 100,
  transfers: [],
};

describe("applyLedgerEvent", () => {
  const inv = { [inventoryKey(1, A)]: 5_000 };

  it("applies events newer than the snapshot watermark", () => {
    const r = applyLedgerEvent(inv, ev(101, -1_230), 100, new Set());
    expect(r.applied).toBe(true);
    expect(r.inventory[inventoryKey(1, A)]).toBe(3_770);
    expect(r.appliedIds.has(101)).toBe(true);
    expect(inv[inventoryKey(1, A)]).toBe(5_000); // input untouched
  });

  it("skips events already contained in the snapshot (id <= max_ledger_id)", () => {
    const ids = new Set<number>();
    for (const id of [50, 100]) {
      const r = applyLedgerEvent(inv, ev(id, -1_000), 100, ids);
      expect(r.applied).toBe(false);
      expect(r.inventory).toBe(inv);
      expect(r.appliedIds).toBe(ids);
    }
  });

  it("never applies the same event twice (realtime redelivery)", () => {
    const first = applyLedgerEvent(inv, ev(101, -1_000), 100, new Set());
    const second = applyLedgerEvent(first.inventory, ev(101, -1_000), 100, first.appliedIds);
    expect(second.applied).toBe(false);
    expect(second.inventory[inventoryKey(1, A)]).toBe(4_000);
  });

  it("creates the (shop, product) entry when missing and may go negative", () => {
    const r = applyLedgerEvent({}, ev(101, -500, 2, B), 100, new Set());
    expect(r.inventory[inventoryKey(2, B)]).toBe(-500);
  });
});

describe("catalog state", () => {
  it("builds from a snapshot: active products sorted by name, inventory keyed by shop/product", () => {
    const s = catalogFromSnapshot({ ...snapshot, products: [...snapshot.products, product("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "Kiwi", { is_active: false })] });
    expect(s.products.map((p) => p.name)).toEqual(["Aguacate", "Uva Blanca"]);
    expect(stockGrams(s.inventory, 1, A)).toBe(5_000);
    expect(stockGrams(s.inventory, 2, A)).toBe(0);
    expect(s.maxLedgerId).toBe(100);
  });

  it("remembers whose stock is not current, and shows the last count or nothing for it, never the recorded grams", () => {
    const counted = { basis: "count" as const, counted_at: "2026-12-15T20:30:00Z", counted_grams: 25_000, arrived_since: true };
    const inventory = [...snapshot.inventory, { shop_id: 2 as const, product_id: A, remaining_grams: 180_000, remaining_crates: 18, basis: "none" as const }];
    let s = catalogFromSnapshot({ ...snapshot, inventory: inventory.map((r) => (r.shop_id === 3 ? { ...r, ...counted } : r)) });
    const shown = () => ([1, 2, 3] as const).map((shop) => shownStockOf(s, shop, A));
    const lastCount = { kind: "counted", quantity: { amount: 25_000, unit: "g" }, quarters: null, at: "2026-12-15T20:30:00Z", arrivedSince: true };
    expect(shown()).toEqual([{ kind: "current", quantity: { amount: 5_000, unit: "g" } }, { kind: "unknown" }, lastCount]);
    // A sale heard live changes the record, not what is known of it.
    s = applyLedgerToCatalog(applyLedgerToCatalog(s, ev(101, -1_000)), ev(102, -1_000, 3));
    expect(shown()).toEqual([{ kind: "current", quantity: { amount: 4_000, unit: "g" } }, { kind: "unknown" }, lastCount]);
    expect(stockGrams(s.inventory, 3, A)).toBe(39_000);
    // The next snapshot decides again.
    s = catalogFromSnapshot({ ...snapshot, max_ledger_id: 102 }, s.recentEvents);
    expect(shown()[2]).toEqual({ kind: "current", quantity: { amount: 40_000, unit: "g" } });
    // A product that never arrived in a shop: there is none.
    expect(shownStockOf(s, 2, B)).toEqual({ kind: "current", quantity: { amount: 0, unit: "g" } });
  });

  it("replays realtime events that are newer than a fresh snapshot (reconciliation race)", () => {
    let s = catalogFromSnapshot(snapshot);
    s = applyLedgerToCatalog(s, ev(101, -1_000)); // arrives while the reconcile fetch is in flight
    s = applyLedgerToCatalog(s, ev(102, -2_000));
    // The new snapshot already contains 101 but not 102.
    const fresh: PosInventoryResponse = { ...snapshot, inventory: [{ shop_id: 1, product_id: A, remaining_grams: 4_000, remaining_crates: 0.4 }], max_ledger_id: 101 };
    const next = catalogFromSnapshot(fresh, s.recentEvents);
    expect(stockGrams(next.inventory, 1, A)).toBe(2_000);
    expect([...next.appliedIds]).toEqual([102]);
    expect(next.recentEvents.map((e) => e.id)).toEqual([102]);
  });

  it("resets the applied-id set on every snapshot", () => {
    let s = catalogFromSnapshot(snapshot);
    s = applyLedgerToCatalog(s, ev(101, -1_000));
    const next = catalogFromSnapshot({ ...snapshot, max_ledger_id: 101 }, s.recentEvents);
    expect(next.appliedIds.size).toBe(0);
  });

  it("upserts products, hides inactive ones and ignores out-of-order updates", () => {
    let s = catalogFromSnapshot(snapshot);
    s = upsertProduct(s, product(A, "Aguacate", { current_retail_price_per_kg: 3.49, updated_at: "2026-12-16T09:00:00.000Z" }));
    expect(s.products.find((p) => p.id === A)?.current_retail_price_per_kg).toBe(3.49);

    const stale = upsertProduct(s, product(A, "Aguacate", { current_retail_price_per_kg: 1, updated_at: "2026-12-16T08:30:00.000Z" }));
    expect(stale).toBe(s);

    s = upsertProduct(s, product("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", "Berenjena", { category_bracket: "Hortaliza" }));
    expect(s.products.map((p) => p.name)).toEqual(["Aguacate", "Berenjena", "Uva Blanca"]);

    s = upsertProduct(s, product(B, "Uva Blanca", { is_active: false, updated_at: "2026-12-16T10:00:00.000Z" }));
    expect(s.products.map((p) => p.name)).toEqual(["Aguacate", "Berenjena"]);
  });

  it("replays in-flight product/transfer changes onto a snapshot read before they committed", () => {
    // Snapshot read just before "Approve & Push" committed: old price, transfer still pending, Uva active.
    const stale: PosInventoryResponse = { ...snapshot, transfers: [transfer()] };
    const changes: CatalogChange[] = [
      { kind: "product", product: product(A, "Aguacate", { current_retail_price_per_kg: 1.99, updated_at: "2026-12-16T09:00:00.000Z" }) },
      { kind: "transfer", transfer: transfer({ status: "approved", resolved_at: "2026-12-16T09:00:01.000Z" }) },
      { kind: "product", product: product(B, "Uva Blanca", { is_active: false, updated_at: "2026-12-16T09:00:02.000Z" }) },
    ];
    const next = catalogFromSnapshot(stale, [], changes);
    expect(next.products.map((p) => [p.name, p.current_retail_price_per_kg])).toEqual([["Aguacate", 1.99]]);
    expect(next.transfers.map((t) => t.status)).toEqual(["approved"]);
  });

  it("a snapshot newer than the replayed changes wins (older versions are ignored)", () => {
    const fresh: PosInventoryResponse = {
      ...snapshot,
      products: [product(A, "Aguacate", { current_retail_price_per_kg: 3.49, updated_at: "2026-12-16T10:00:00.000Z" })],
      transfers: [transfer({ status: "rejected", resolved_at: "2026-12-16T10:00:00.000Z" })],
    };
    const changes: CatalogChange[] = [
      { kind: "product", product: product(A, "Aguacate", { current_retail_price_per_kg: 1.99, updated_at: "2026-12-16T09:00:00.000Z" }) },
      { kind: "transfer", transfer: transfer() }, // late pending INSERT
    ];
    const next = catalogFromSnapshot(fresh, [], changes);
    expect(next.products.map((p) => p.current_retail_price_per_kg)).toEqual([3.49]);
    expect(next.transfers.map((t) => t.status)).toEqual(["rejected"]);
  });

  it("replays inserts and deletes in arrival order", () => {
    const C = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const changes: CatalogChange[] = [
      { kind: "product", product: product(C, "Caqui", { updated_at: "2026-12-16T09:00:00.000Z" }) },
      { kind: "transfer", transfer: transfer() },
      { kind: "product-deleted", id: B },
    ];
    let next = catalogFromSnapshot(snapshot, [], changes);
    expect(next.products.map((p) => p.name)).toEqual(["Aguacate", "Caqui"]);
    expect(next.transfers).toHaveLength(1);
    next = applyCatalogChange(next, { kind: "transfer-deleted", id: T1 });
    expect(next.transfers).toEqual([]);
  });

  it("upserts transfers newest first and never reverts a resolved one to pending", () => {
    let s = catalogFromSnapshot(snapshot);
    s = upsertTransfer(s, transfer());
    s = upsertTransfer(s, transfer({ id: "ffffffff-ffff-4fff-8fff-ffffffffffff", requested_at: "2026-12-16T10:00:00.000Z" }));
    expect(s.transfers.map((t) => t.id)).toEqual(["ffffffff-ffff-4fff-8fff-ffffffffffff", T1]);
    s = upsertTransfer(s, transfer({ status: "approved", resolved_at: "2026-12-16T09:05:00.000Z" }));
    expect(s.transfers.find((t) => t.id === T1)?.status).toBe("approved");
    const late = upsertTransfer(s, transfer({ status: "pending" }));
    expect(late).toBe(s);
  });
});

describe("filters and levels", () => {
  const products = [
    product(A, "Manzana"),
    product(B, "Lechuga", { category_bracket: "Verdura", is_promo: true }),
    product(T1, "Nueces", { category_bracket: "Frutos Secos" }),
  ];

  it("filters by category tab; Ofertas = is_promo; Todo includes every category", () => {
    expect(filterProducts(products, "Todo")).toHaveLength(3);
    expect(filterProducts(products, "Fruta").map((p) => p.name)).toEqual(["Manzana"]);
    expect(filterProducts(products, "Verdura").map((p) => p.name)).toEqual(["Lechuga"]);
    expect(filterProducts(products, "Hortaliza")).toEqual([]);
    expect(filterProducts(products, "Ofertas").map((p) => p.name)).toEqual(["Lechuga"]);
  });

  it("classifies stock: out <= 0, low < 1 crate", () => {
    expect(stockLevel(0, 10_000)).toBe("out");
    expect(stockLevel(-5, 10_000)).toBe("out");
    expect(stockLevel(9_999, 10_000)).toBe("low");
    expect(stockLevel(10_000, 10_000)).toBe("ok");
  });
});
