/**
 * The till's tabs and the list each one shows (pure, tested). "Más vendidos" comes first and
 * opens the till, so what sells most is one tap away; long lists also offer an A to Z jump.
 */
import type { Product } from "@/lib/contracts";
import type { InventoryGrams } from "@/lib/pos/catalog";
import { stockGrams } from "@/lib/pos/catalog";

export const SALE_TABS = [
  { value: "top", label: "Más vendidos" },
  { value: "Fruta", label: "Fruta" },
  { value: "Verdura", label: "Verdura" },
  { value: "Hortaliza", label: "Hortaliza" },
  { value: "secos", label: "Secos y otros" },
  { value: "Ofertas", label: "Ofertas" },
  { value: "Todo", label: "Todo" },
] as const;

export type SaleTab = (typeof SALE_TABS)[number]["value"];

/** "Más vendidos" holds two screens of a tablet: the twelve most sold, then the next twelve. */
export const TOP_SCREEN = 12;
export const TOP_COUNT = 2 * TOP_SCREEN;
/** A longer list than this offers the A to Z jump. */
export const LONG_LIST = 24;

/**
 * The ids for "Más vendidos", most sold first: the shop's sale lines of the last days, one
 * entry per line. Without enough sales the list is completed with what the shop has most of,
 * so a new shop still opens on something it can sell.
 */
export function rankPopular(soldLines: readonly string[], products: readonly Product[], inventory: InventoryGrams, shopId: Parameters<typeof stockGrams>[1]): string[] {
  const active = new Map(products.map((p) => [p.id, p]));
  const lines = new Map<string, number>();
  for (const id of soldLines) if (active.has(id)) lines.set(id, (lines.get(id) ?? 0) + 1);
  const name = (id: string) => active.get(id)?.name ?? "";
  const top = [...lines.keys()].sort((a, b) => (lines.get(b) ?? 0) - (lines.get(a) ?? 0) || name(a).localeCompare(name(b), "es")).slice(0, TOP_COUNT);
  if (top.length >= TOP_SCREEN) return top;
  const chosen = new Set(top);
  const stocked = products
    .filter((p) => !chosen.has(p.id) && stockGrams(inventory, shopId, p.id) > 0)
    .sort((a, b) => stockGrams(inventory, shopId, b.id) - stockGrams(inventory, shopId, a.id) || a.name.localeCompare(b.name, "es"));
  return [...top, ...stocked.map((p) => p.id)].slice(0, TOP_COUNT);
}

/** `products` arrive sorted by name; "top" keeps that order within each screenful of the ranking. */
export function productsFor(tab: SaleTab, products: readonly Product[], popular: readonly string[]): Product[] {
  switch (tab) {
    case "top": {
      const rank = new Map(popular.map((id, i) => [id, i]));
      return products
        .filter((p) => rank.has(p.id))
        .sort((a, b) => Math.floor((rank.get(a.id) ?? 0) / TOP_SCREEN) - Math.floor((rank.get(b.id) ?? 0) / TOP_SCREEN));
    }
    case "Todo":
      return [...products];
    case "Ofertas":
      return products.filter((p) => p.is_promo);
    case "secos":
      return products.filter((p) => p.category_bracket === "Frutos Secos" || p.category_bracket === "Otros");
    default:
      return products.filter((p) => p.category_bracket === tab);
  }
}

/** The letter a product is found under: "Á" counts as A, "Ñ" is its own letter. */
export function initialOf(name: string): string {
  const first = name.trim().charAt(0).toLocaleUpperCase("es");
  if (first === "Ñ") return first;
  return first.normalize("NFD").charAt(0);
}
