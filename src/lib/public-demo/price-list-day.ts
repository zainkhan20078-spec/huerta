import { dayId } from "./scale-day";

/**
 * The public demo's "Precios nuevos": the list Tienda 3 finds this morning, the day in, rows out. Invented figures.
 * Tienda 3 said two opening days ago that four prices were in its scales; those four were published anew this
 * morning, so they are on its list: Tomate Daniela, Naranja and Aguacate with their codes, Plátano de Canarias
 * without one. The new price of each is the catalogue's own, so nothing else in the demo changes.
 *
 * To join it: call it once, for the shop on its scale, with the two moments (ISO; `confirmedAt` two opening days
 * before the demo's day at 09:05, `publishedAt` the demo's day at 08:30, or the engine's morning) and the
 * catalogue's prices. Load it after confirmedAndBudget() (evenings.ts), whose confirmation of every product is the
 * older one, with triggers off as the other rows are. The local seed can insert the same rows.
 *
 * For the guide: "A shop that sells on its own scale has no price sent to it: somebody keys each one in by hand.
 * Its tablet lists the new ones under «Precios nuevos», in figures to be read from across the counter, with a tick
 * for each and «Ya están puestos» when all are in. A price that changes while somebody is typing loses its tick and
 * says so. The manager sees under «Descarga y precios» and on «Resumen» which shop has not confirmed yet, and can
 * copy the list into a message. Huerta changes no scale and cannot tell whether one was changed: «confirmado» means
 * that somebody in the shop said so."
 */

/** By the catalogue's names; `was`: cents. */
export const PRICE_LIST_CHANGES: readonly { name: string; code: string | null; was: number }[] = [
  { name: "Tomate Daniela", code: "12", was: 195 },
  { name: "Naranja", code: "15", was: 165 },
  { name: "Aguacate", code: "31", was: 465 },
  { name: "Plátano de Canarias", code: null, was: 235 },
];

export const PRICE_LIST_COLUMNS = {
  scale_codes: "shop_id, code, product_id",
  product_prices: "product_id, valid_from, price_per_kg, source",
  scale_prices_set: "event_id, shop_id, product_id, set_at, price_per_kg",
} as const;

export type PriceListRows = Record<keyof typeof PRICE_LIST_COLUMNS, (string | number | null)[][]>;

export interface PriceListFacts {
  shop: number;
  confirmedAt: string;
  publishedAt: string;
  products: ReadonlyArray<{ id: string; name: string; priceCents: number }>;
}

const eur = (cents: number): string => (cents / 100).toFixed(2);

export function priceListDay({ shop, confirmedAt, publishedAt, products }: PriceListFacts): PriceListRows {
  const rows: PriceListRows = { scale_codes: [], product_prices: [], scale_prices_set: [] };
  const event = dayId(`${confirmedAt} prices ${shop}`);
  // The price of the confirmation stood since just before it.
  const before = new Date(Date.parse(confirmedAt) - 60_000).toISOString();
  for (const { name, code, was } of PRICE_LIST_CHANGES) {
    const product = products.find((p) => p.name === name);
    if (!product) continue;
    if (code !== null) rows.scale_codes.push([shop, code, product.id]);
    rows.product_prices.push([product.id, before, eur(was), "publish"], [product.id, publishedAt, eur(product.priceCents), "publish"]);
    rows.scale_prices_set.push([event, shop, product.id, confirmedAt, eur(was)]);
  }
  return rows;
}
