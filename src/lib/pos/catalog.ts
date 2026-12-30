import type { CategoryBracket, InventoryRow, Product, ShopId, StockTransfer } from "@/lib/contracts";
import { shownStock, type ShownStock, type StockRow } from "@/lib/stock";
import type { LedgerEvent, PosInventoryResponse } from "./schemas";

/**
 * Live catalog state for the POS (pure functions; the realtime/polling plumbing
 * lives in live-catalog-store.ts).
 *
 * Consistency model: a reconciliation snapshot carries max_ledger_id, taken in the
 * same MVCC snapshot as the inventory rows. A Realtime ledger INSERT is applied
 * only if its id is greater than that watermark and was not applied before, so
 * nothing is counted twice. Events applied on top of a snapshot are remembered
 * and replayed onto the next snapshot when they are still newer than it, so a
 * reconciliation that races an INSERT never drops it.
 *
 * Products and transfers have no watermark. A snapshot may have read them just
 * before a publish/approval committed and still arrive after the Realtime UPDATE
 * (inventory_snapshot waits for in-flight ledger writers before answering). So
 * the product/transfer changes received while the reconciliation request was in
 * flight are replayed onto the snapshot through the same guards as live events:
 * an older product version never replaces a newer one, and a resolved transfer
 * never goes back to pending.
 */

/** grams remaining keyed by `${shopId}:${productId}` */
export type InventoryGrams = Readonly<Record<string, number>>;

/** Units remaining of goods sold by unit, keyed as InventoryGrams. Never added to grams. */
export type InventoryUnits = Readonly<Record<string, number>>;

/** What a row says when its stock is not current: show the last count and its date, or nothing. */
export type StockBasis = Pick<InventoryRow, "basis" | "counted_at" | "counted_grams" | "counted_units" | "counted_quarters" | "arrived_since">;
/**
 * The pairs of shop and product whose recorded stock is not current, keyed as InventoryGrams. A pair that
 * is not here is current. The grams of one that is are "at most this": show shownStockOf(), never them.
 */
export type NotCurrentStock = Readonly<Record<string, StockBasis>>;

export interface CatalogState {
  /** Active products only, sorted by name (es). */
  products: readonly Product[];
  inventory: InventoryGrams;
  units: InventoryUnits;
  notCurrent: NotCurrentStock;
  maxLedgerId: number;
  appliedIds: ReadonlySet<number>;
  /** Ledger events applied on top of the current snapshot (all have id > maxLedgerId). */
  recentEvents: readonly LedgerEvent[];
  /** Newest first. */
  transfers: readonly StockTransfer[];
}

const MAX_RECENT_EVENTS = 2000;
const MAX_TRANSFERS = 200;

export function inventoryKey(shopId: ShopId, productId: string): string {
  return `${shopId}:${productId}`;
}

export function inventoryFromRows(rows: readonly StockRow[]): InventoryGrams {
  const out: Record<string, number> = {};
  for (const r of rows) if ("remaining_grams" in r) out[inventoryKey(r.shop_id, r.product_id)] = r.remaining_grams;
  return out;
}

export function unitsFromRows(rows: readonly StockRow[]): InventoryUnits {
  const out: Record<string, number> = {};
  for (const r of rows) if ("remaining_units" in r) out[inventoryKey(r.shop_id, r.product_id)] = r.remaining_units;
  return out;
}

export function notCurrentFromRows(rows: readonly StockRow[]): NotCurrentStock {
  const out: Record<string, StockBasis> = {};
  for (const { shop_id, product_id, basis, counted_at, counted_grams, counted_units, counted_quarters, arrived_since } of rows) {
    if (basis !== undefined) out[inventoryKey(shop_id, product_id)] = { basis, counted_at, counted_grams, counted_units, counted_quarters, arrived_since };
  }
  return out;
}

/** The recorded grams. On a screen use shownStockOf(): where stock is not current they would pass for stock. */
export function stockGrams(inventory: InventoryGrams, shopId: ShopId, productId: string): number {
  return inventory[inventoryKey(shopId, productId)] ?? 0;
}

/**
 * What to show as the stock of a product in a shop: the quantity, the last count, or that nothing is known.
 *   stockLabel(shownStockOf(catalog, 3, product.id), product.default_crate_weight_grams)   // "2,5 cajas, contado ayer"
 * Goods by unit have a row in every active shop, so one that is not in the state yet is asked about as weighed: 0.
 */
export function shownStockOf(state: Stock, shopId: ShopId, productId: string): ShownStock {
  // No row: it never arrived in this shop, so there is none.
  return shownStock(stockRowOf(state, shopId, productId) ?? { shop_id: shopId, product_id: productId, remaining_grams: 0, remaining_crates: 0 });
}

/** The poll's stock. `units` must be given: without it a product sold by unit would have no row, and nothing would say so. */
type Stock = Pick<CatalogState, "inventory" | "units" | "notCurrent">;

/** The row as the poll gave it, live events included; undefined = none. For wasteQuestion() and countQuestion(), never for a screen. */
export function stockRowOf(state: Stock, shopId: ShopId, productId: string): StockRow | undefined {
  const key = inventoryKey(shopId, productId);
  const remaining_units = state.units[key];
  if (remaining_units !== undefined) return { shop_id: shopId, product_id: productId, remaining_units, ...state.notCurrent[key] };
  const remaining_grams = state.inventory[key];
  return remaining_grams === undefined ? undefined : { shop_id: shopId, product_id: productId, remaining_grams, remaining_crates: 0, ...state.notCurrent[key] };
}

export type StockLevel = "out" | "low" | "ok";

/** out: <= 0 g ; low: less than one crate ; ok otherwise. */
export function stockLevel(grams: number, crateWeightGrams: number): StockLevel {
  if (grams <= 0) return "out";
  if (crateWeightGrams > 0 && grams < crateWeightGrams) return "low";
  return "ok";
}

/**
 * Applies one Realtime inventory_ledger INSERT to the stock it is about: the grams, or the units for a row
 * in units. Pure: returns new objects when applied, the same references when skipped.
 */
export function applyLedgerEvent(
  inventory: InventoryGrams,
  event: LedgerEvent,
  maxLedgerId: number,
  appliedIds: ReadonlySet<number>,
): { inventory: InventoryGrams; appliedIds: ReadonlySet<number>; applied: boolean } {
  if (event.id <= maxLedgerId || appliedIds.has(event.id)) return { inventory, appliedIds, applied: false };
  const key = inventoryKey(event.shop_id, event.product_id);
  const ids = new Set(appliedIds);
  ids.add(event.id);
  return { inventory: { ...inventory, [key]: (inventory[key] ?? 0) + (event.grams_delta ?? event.units_delta ?? 0) }, appliedIds: ids, applied: true };
}

const nameCollator = new Intl.Collator("es", { sensitivity: "base", numeric: true });

function sortProducts(products: Product[]): Product[] {
  return products.sort((a, b) => nameCollator.compare(a.name, b.name));
}

function sortTransfers(transfers: StockTransfer[]): StockTransfer[] {
  return transfers.sort((a, b) => Date.parse(b.requested_at) - Date.parse(a.requested_at)).slice(0, MAX_TRANSFERS);
}

export function applyLedgerToCatalog(state: CatalogState, event: LedgerEvent): CatalogState {
  const map = event.grams_delta === null ? "units" : "inventory";
  const r = applyLedgerEvent(state[map], event, state.maxLedgerId, state.appliedIds);
  if (!r.applied) return state;
  const recent = state.recentEvents.length >= MAX_RECENT_EVENTS ? state.recentEvents.slice(1) : state.recentEvents;
  return { ...state, [map]: r.inventory, appliedIds: r.appliedIds, recentEvents: [...recent, event] };
}

/**
 * Replaces the state with a reconciliation snapshot, then replays still-newer
 * realtime ledger events (`carryOver`) and the product/transfer changes received
 * while the snapshot request was in flight (`changes`, in arrival order).
 */
export function catalogFromSnapshot(
  snapshot: Omit<PosInventoryResponse, "inventory"> & { inventory: readonly StockRow[] },
  carryOver: readonly LedgerEvent[] = [],
  changes: readonly CatalogChange[] = [],
): CatalogState {
  let state: CatalogState = {
    products: sortProducts(snapshot.products.filter((p) => p.is_active)),
    inventory: inventoryFromRows(snapshot.inventory),
    units: unitsFromRows(snapshot.inventory),
    notCurrent: notCurrentFromRows(snapshot.inventory),
    maxLedgerId: snapshot.max_ledger_id,
    appliedIds: new Set<number>(),
    recentEvents: [],
    transfers: sortTransfers([...snapshot.transfers]),
  };
  const replay = carryOver.filter((e) => e.id > snapshot.max_ledger_id).sort((a, b) => a.id - b.id);
  for (const e of replay) state = applyLedgerToCatalog(state, e);
  for (const c of changes) state = applyCatalogChange(state, c);
  return state;
}

/** A Realtime products / stock_transfers change (Zod-parsed payload). */
export type CatalogChange =
  | { kind: "product"; product: Product }
  | { kind: "product-deleted"; id: string }
  | { kind: "transfer"; transfer: StockTransfer }
  | { kind: "transfer-deleted"; id: string };

export function applyCatalogChange(state: CatalogState, change: CatalogChange): CatalogState {
  switch (change.kind) {
    case "product":
      return upsertProduct(state, change.product);
    case "product-deleted":
      return removeProduct(state, change.id);
    case "transfer":
      return upsertTransfer(state, change.transfer);
    case "transfer-deleted":
      return removeTransfer(state, change.id);
  }
}

/** Realtime products INSERT/UPDATE: inactive products disappear from the POS. Older versions are ignored. */
export function upsertProduct(state: CatalogState, product: Product): CatalogState {
  const idx = state.products.findIndex((p) => p.id === product.id);
  const existing = idx >= 0 ? state.products[idx] : undefined;
  if (existing && Date.parse(product.updated_at) < Date.parse(existing.updated_at)) return state;
  if (!product.is_active) {
    return existing ? { ...state, products: state.products.filter((p) => p.id !== product.id) } : state;
  }
  const next = [...state.products];
  if (idx >= 0) next[idx] = product;
  else next.push(product);
  return { ...state, products: sortProducts(next) };
}

export function removeProduct(state: CatalogState, productId: string): CatalogState {
  if (!state.products.some((p) => p.id === productId)) return state;
  return { ...state, products: state.products.filter((p) => p.id !== productId) };
}

/** Realtime stock_transfers change. A resolved transfer is never reverted to pending by a late event. */
export function upsertTransfer(state: CatalogState, transfer: StockTransfer): CatalogState {
  const existing = state.transfers.find((t) => t.id === transfer.id);
  if (existing && existing.status !== "pending" && transfer.status === "pending") return state;
  const next = state.transfers.filter((t) => t.id !== transfer.id);
  next.push(transfer);
  return { ...state, transfers: sortTransfers(next) };
}

export function removeTransfer(state: CatalogState, transferId: string): CatalogState {
  if (!state.transfers.some((t) => t.id === transferId)) return state;
  return { ...state, transfers: state.transfers.filter((t) => t.id !== transferId) };
}

// ---------------------------------------------------------------------------
// Category tabs
// ---------------------------------------------------------------------------

export const POS_CATEGORIES = ["Todo", "Fruta", "Verdura", "Hortaliza", "Ofertas"] as const;
export type PosCategory = (typeof POS_CATEGORIES)[number];

const CATEGORY_TABS: ReadonlySet<CategoryBracket> = new Set<CategoryBracket>(["Fruta", "Verdura", "Hortaliza"]);

export function matchesCategory(product: Product, category: PosCategory): boolean {
  if (category === "Todo") return true;
  if (category === "Ofertas") return product.is_promo;
  return CATEGORY_TABS.has(product.category_bracket) && product.category_bracket === category;
}

export function filterProducts(products: readonly Product[], category: PosCategory): Product[] {
  return products.filter((p) => matchesCategory(p, category));
}
