import type { IvaRate } from "../contracts";
import { dayId } from "./scale-day";

/**
 * The public demo's packaged goods (IJ.md section 7): the catalogue and its prices. Invented goods and figures. The engine loads
 * these rows with triggers off when it opens; what comes in and goes out of the shops is unit-day.ts and trade.ts.
 */

export interface PackagedGoods {
  name: string;
  unitsPerCase: number;
  minUnits: number;
  /** Cents. */
  price: number;
  offer: { units: number; price: number } | null;
  /** Cents of one unit, as printed: without IVA and recargo. */
  cost: number;
  iva: IvaRate;
  /** Cases each shop gets, and sells, in a week (unit-day.ts). */
  cases: number;
}

export const PACKAGED_GOODS: readonly PackagedGoods[] = [
  { name: "Refresco de cola Demo 2 L", unitsPerCase: 12, minUnits: 6, price: 150, offer: { units: 2, price: 280 }, cost: 100, iva: 21, cases: 2 },
  { name: "Judías Demo 400 g", unitsPerCase: 12, minUnits: 6, price: 150, offer: null, cost: 90, iva: 10, cases: 1 },
  { name: "Zacuscă Demo 300 g", unitsPerCase: 6, minUnits: 6, price: 295, offer: null, cost: 185, iva: 10, cases: 1 },
  { name: "Agua Demo 1,5 L", unitsPerCase: 6, minUnits: 12, price: 70, offer: null, cost: 35, iva: 10, cases: 2 },
  { name: "Zumo de naranja Demo 1 L", unitsPerCase: 12, minUnits: 6, price: 195, offer: null, cost: 120, iva: 10, cases: 1 },
  { name: "Tomate triturado Demo 400 g", unitsPerCase: 12, minUnits: 6, price: 115, offer: null, cost: 65, iva: 10, cases: 1 },
  { name: "Miel Demo 500 g", unitsPerCase: 6, minUnits: 3, price: 595, offer: null, cost: 370, iva: 10, cases: 1 },
  { name: "Huevos Demo docena", unitsPerCase: 15, minUnits: 8, price: 245, offer: null, cost: 165, iva: 4, cases: 2 },
];

/** Tables in the order their rows are loaded. */
export const PACKAGED_COLUMNS = {
  products: "id, name, category_bracket, sold_by, units_per_case, min_units, unit_price, offer_units, offer_price, iva_percent, is_active, image_url",
  product_prices: "product_id, valid_from, unit_price, offer_units, offer_price, source",
} as const;
export type PackagedRows = Record<keyof typeof PACKAGED_COLUMNS, (string | number | boolean | null)[][]>;

const eur = (cents: number): string => (cents / 100).toFixed(2);

export const packagedId = (name: string): string => dayId(`packaged ${name}`);

/** "Judías Demo 400 g" -> "judias-demo-400-g": the picture's file. */
export const packagedPicture = (name: string): string =>
  `/demo/products/${name.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.webp`;

/**
 * `at`: since when they have these prices (ISO). `colaAt`: the cola's, the first of them, is of this morning, so that it is on
 * the list of prices the scale shop has still to key in.
 */
export function packagedGoodsRows(at: string, colaAt: string = at): PackagedRows {
  const rows: PackagedRows = { products: [], product_prices: [] };
  for (const g of PACKAGED_GOODS) {
    const product = packagedId(g.name);
    const offer = [g.offer?.units ?? null, g.offer ? eur(g.offer.price) : null];
    rows.products.push([product, g.name, "Envasados", "unit", g.unitsPerCase, g.minUnits, eur(g.price), ...offer, g.iva, true, packagedPicture(g.name)]);
    rows.product_prices.push([product, g === PACKAGED_GOODS[0] ? colaAt : at, eur(g.price), ...offer, "publish"]);
  }
  return rows;
}
