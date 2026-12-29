/**
 * The till's tabs and the list each one shows (pure, tested). "Más vendidos" comes first and
 * opens the till, so what sells most is one tap away; long lists also offer an A to Z jump.
 */
import type { Product } from "@/lib/contracts";
import type { InventoryGrams } from "@/lib/pos/catalog";
import { stockGrams } from "@/lib/pos/catalog";
import { soldByUnit } from "@/lib/pos/unit-stock";

export const SALE_TABS = [
  { value: "top", label: "Más vendidos" },
  { value: "Fruta", label: "Fruta" },
  { value: "Verdura", label: "Verdura" },
  { value: "Hortaliza", label: "Hortaliza" },
  { value: "secos", label: "Secos y otros" },
  { value: "Ofertas", label: "Ofertas" },
  { value: "Todo", label: "Todo" },
] as const;

/** Stands before "Ofertas" when the till sells packaged goods. */
const PACKAGED_TAB = { value: "Envasados", label: "Envasados" } as const;

export type SaleTab = (typeof SALE_TABS)[number]["value"] | (typeof PACKAGED_TAB)["value"];

/** The tabs of this catalogue: "Envasados" only with such goods in it, "Ofertas" only with offers on. */
export function saleTabsFor(products: readonly Product[], offers: boolean): ReadonlyArray<{ value: SaleTab; label: string }> {
  const tabs: Array<{ value: SaleTab; label: string }> = SALE_TABS.filter((t) => offers || t.value !== "Ofertas");
  if (products.some(soldByUnit)) tabs.splice(tabs.findIndex((t) => t.value === "secos") + 1, 0, PACKAGED_TAB);
  return tabs;
}

/** "Más vendidos" holds two screens of a tablet: the twelve most sold, then the next twelve. */
export const TOP_SCREEN = 12;
export const TOP_COUNT = 2 * TOP_SCREEN;
/** A longer list than this offers the A to Z jump. */
export const LONG_LIST = 24;

/**
 * The ids for "Más vendidos", most sold first: the shop's sale lines of the last days, one
 * entry per line. Without enough sales the list is completed with what the shop has most of,
 * then by name, so a new shop still opens on something it can sell.
 */
export function rankPopular(soldLines: readonly string[], products: readonly Product[], inventory: InventoryGrams, shopId: Parameters<typeof stockGrams>[1]): string[] {
  const active = new Map(products.map((p) => [p.id, p]));
  const lines = new Map<string, number>();
  for (const id of soldLines) if (active.has(id)) lines.set(id, (lines.get(id) ?? 0) + 1);
  const name = (id: string) => active.get(id)?.name ?? "";
  const top = [...lines.keys()].sort((a, b) => (lines.get(b) ?? 0) - (lines.get(a) ?? 0) || name(a).localeCompare(name(b), "es")).slice(0, TOP_COUNT);
  if (top.length >= TOP_SCREEN) return top;
  const chosen = new Set(top);
  const stock = (p: Product) => Math.max(0, stockGrams(inventory, shopId, p.id));
  // Packaged goods after every weighed one: units are never compared with grams.
  const rest = products.filter((p) => !chosen.has(p.id)).sort((a, b) => Number(soldByUnit(a)) - Number(soldByUnit(b)) || stock(b) - stock(a) || a.name.localeCompare(b.name, "es"));
  return [...top, ...rest.map((p) => p.id)].slice(0, TOP_COUNT);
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
      return products.filter((p) => p.is_promo || p.offer_units != null);
    case "secos":
      return products.filter((p) => p.category_bracket === "Frutos Secos" || p.category_bracket === "Otros");
    default:
      return products.filter((p) => p.category_bracket === tab);
  }
}

/** Lower case without accents, so "nora" finds "Ñora" and "limon" finds "Limón". */
const plain = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");

/** Products whose name holds every word typed, in the list's order. */
export function searchProducts(products: readonly Product[], query: string): Product[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return products.filter((p) => {
    const name = plain(p.name);
    return words.every((word) => name.includes(word));
  });
}

/** The letter a product is found under: "Á" counts as A, "Ñ" is its own letter. */
export function initialOf(name: string): string {
  const first = name.trim().charAt(0).toLocaleUpperCase("es");
  if (first === "Ñ") return first;
  return first.normalize("NFD").charAt(0);
}
