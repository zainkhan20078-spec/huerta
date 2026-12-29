import { TAX_PER_MILLE } from "../money";
import type { IvaRate } from "../contracts";
import { dayId } from "./scale-day";

/**
 * The public demo's packaged goods (IJ.md section 7): the catalogue, its prices and one delivery of it, the moments in, rows
 * out. Invented goods and figures. Nothing loads them yet: whoever joins them loads the rows in this order with triggers off,
 * rebuilds the stock (private.rebuild_stock_levels), adds the days (unit-day.ts), "Demo" and "L" to the names the catalogue
 * test allows, and "ă" to the letters of the picture's file name. The pictures are in public/demo/products under the names
 * the rows already carry. Not here: days on which units sell (the delivery alone lets a visitor sell, count and throw away).
 *
 * For the guide: "Packaged goods (drinks, tins, jars, eggs) are sold by the unit: on the tablet one tap is one unit, nothing
 * is weighed, and an offer such as «2 por 2,80 €» is worked out on the line. Staff bin them by units, count them as cases and
 * loose units under «Contar envasados», and ask other shops for whole cases. The manager receives them by the case, from an
 * invoice or «Añadir a mano», sets the price of one unit, the offer and each shop's minimum, and «Compra» asks for a case
 * where a shop is at or below it. Cierre adds them up in units, apart from the kilos. «Envasados por unidades» switches all
 * of it; it starts off where no shop charges on the tablet."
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
}

export const PACKAGED_GOODS: readonly PackagedGoods[] = [
  { name: "Refresco de cola Demo 2 L", unitsPerCase: 12, minUnits: 6, price: 150, offer: { units: 2, price: 280 }, cost: 100, iva: 21 },
  { name: "Judías Demo 400 g", unitsPerCase: 12, minUnits: 6, price: 150, offer: null, cost: 90, iva: 10 },
  { name: "Zacuscă Demo 300 g", unitsPerCase: 6, minUnits: 6, price: 295, offer: null, cost: 185, iva: 10 },
  { name: "Agua Demo 1,5 L", unitsPerCase: 6, minUnits: 12, price: 70, offer: null, cost: 35, iva: 10 },
  { name: "Zumo de naranja Demo 1 L", unitsPerCase: 12, minUnits: 6, price: 195, offer: { units: 3, price: 550 }, cost: 120, iva: 10 },
  { name: "Tomate triturado Demo 400 g", unitsPerCase: 12, minUnits: 6, price: 115, offer: null, cost: 65, iva: 10 },
  { name: "Miel Demo 500 g", unitsPerCase: 6, minUnits: 3, price: 595, offer: null, cost: 370, iva: 10 },
  { name: "Huevos Demo docena", unitsPerCase: 15, minUnits: 8, price: 245, offer: null, cost: 165, iva: 4 },
];

/** Tables in the order their rows are loaded. */
export const PACKAGED_COLUMNS = {
  products: "id, name, category_bracket, sold_by, units_per_case, min_units, unit_price, offer_units, offer_price, iva_percent, is_active, image_url",
  product_prices: "product_id, valid_from, unit_price, offer_units, offer_price, source",
  invoices: "id, supplier_id, invoice_date, source, status, created_at, updated_at",
  invoice_lines:
    "id, invoice_id, supplier_id, product_id, raw_product_name, crates_bought, crates_unloaded, sold_by, units_per_case, line_amount, cost_per_unit, iva_percent, markup_percent, final_unit_price, status, created_at, updated_at, published_at",
  unloading_events: "id, invoice_line_id, shop_id, confirmed_crates, created_at, posted_to_ledger_at",
  inventory_ledger: "shop_id, product_id, units_delta, movement_type, reference_id, note, happened_at, created_at",
} as const;
export type PackagedRows = Record<keyof typeof PACKAGED_COLUMNS, (string | number | boolean | null)[][]>;

const eur = (cents: number): string => (cents / 100).toFixed(2);

/** `day`: the delivery's, `at`: when it was in the shops and priced (ISO). One case of everything to each shop. */
/** "Judías Demo 400 g" -> "judias-demo-400-g": the picture's file. */
export const packagedPicture = (name: string): string =>
  `/demo/products/${name.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.webp`;

export function packagedGoodsRows({ day, at, shops, supplierId }: { day: string; at: string; shops: readonly number[]; supplierId: string | null }): PackagedRows {
  const rows: PackagedRows = { products: [], product_prices: [], invoices: [], invoice_lines: [], unloading_events: [], inventory_ledger: [] };
  const invoice = dayId(`${day} packaged invoice`);
  rows.invoices.push([invoice, supplierId, day, "ai", "published", at, at]);
  for (const g of PACKAGED_GOODS) {
    const product = dayId(`packaged ${g.name}`);
    const line = dayId(`${day} packaged line ${g.name}`);
    const offer = [g.offer?.units ?? null, g.offer ? eur(g.offer.price) : null];
    const markup = (g.price / ((g.cost * (1000 + TAX_PER_MILLE[g.iva])) / 1000) - 1) * 100;
    rows.products.push([product, g.name, "Envasados", "unit", g.unitsPerCase, g.minUnits, eur(g.price), ...offer, g.iva, true, packagedPicture(g.name)]);
    rows.product_prices.push([product, at, eur(g.price), ...offer, "publish"]);
    rows.invoice_lines.push([
      line, invoice, supplierId, product, g.name.toUpperCase(), shops.length, shops.length, "unit", g.unitsPerCase, eur(g.cost * g.unitsPerCase * shops.length), eur(g.cost), g.iva, markup.toFixed(2), eur(g.price), "published", at, at, at,
    ]);
    for (const shop of shops) {
      const event = dayId(`${day} packaged ${g.name} ${shop}`);
      rows.unloading_events.push([event, line, shop, 1, at, at]);
      rows.inventory_ledger.push([shop, product, g.unitsPerCase, "unloading", event, `invoice_line:${line}`, at, at]);
    }
  }
  return rows;
}
