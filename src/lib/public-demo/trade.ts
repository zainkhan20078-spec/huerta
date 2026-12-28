import { addDays, madridParts, weekdayOf } from "../time";

/**
 * The invented trade of the public demo: a pure function of the catalogue, the holiday calendar
 * and the day. The same day always gives the same tickets, so every server instance shows the
 * same shop, and any day of any year can be made on the spot (no history is stored).
 *
 * Trade follows the real calendar (closed days have nothing), 09:00-14:00 and 17:00-20:30:
 * Friday and Saturday +30 %, Monday and Tuesday -15 %, and more in the days before a fiesta. Each
 * open morning the shops restock; at midday and at closing there is waste, a sell-out or two, one
 * count below zero and a sale at an old price, so that there is something to look at when
 * closing the day. Weights are multiples of 5 g.
 *
 * The rows are what record_sale, create_manual_item + publish_invoice_lines, record_spoilage and
 * the transfer functions would have written (tests/public-demo/shop.test.ts checks it).
 */

export interface DemoProduct {
  id: string;
  name: string;
  category: string;
  priceCents: number;
  crateGrams: number;
  /** Invoice cost €/kg, before tax. */
  cost: number;
  dailyGrams: number;
  basketGrams: number;
  isPromo: boolean;
}

export interface DemoEvent {
  date: string;
  multiplier: number;
  categories: readonly string[];
  productIds: readonly string[];
  closed: boolean;
}

export interface DemoShopData {
  shops: ReadonlyArray<{ id: number; name: string }>;
  products: readonly DemoProduct[];
  events: readonly DemoEvent[];
  supplierId: string;
}

/** Tables in the order their rows must be loaded, with the columns of each row. */
export const TRADE_COLUMNS = {
  invoices: "id, supplier_id, invoice_date, source, status, created_at, updated_at",
  invoice_lines:
    "id, invoice_id, supplier_id, product_id, raw_product_name, crates_bought, crates_unloaded, total_weight_grams, cost_per_kg, markup_percent, final_retail_price_per_kg, is_promo, status, created_at, updated_at, published_at",
  unloading_events: "id, invoice_line_id, shop_id, confirmed_crates, created_at, posted_to_ledger_at",
  stock_transfers: "id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, status, requested_at, resolved_at, requested_by",
  sales: "id, shop_id, total_amount, payment_method, created_at, received_at",
  sale_items: "id, sale_id, product_id, grams_sold, price_per_kg_snapshot, cost_per_kg_snapshot, line_total, created_at, list_price_per_kg",
  inventory_ledger: "id, shop_id, product_id, grams_delta, movement_type, reference_id, note, created_at",
} as const;

export type TradeTable = keyof typeof TRADE_COLUMNS;
type Cell = string | number | boolean | null;
export type TradeRows = Record<TradeTable, Cell[][]>;

export const emptyRows = (): TradeRows => ({ invoices: [], invoice_lines: [], unloading_events: [], stock_transfers: [], sales: [], sale_items: [], inventory_ledger: [] });

/** History shown before the current day. */
export const HISTORY_DAYS = 7;
const SLOT_MINUTES = 4;
const OPENING: ReadonlyArray<readonly [from: number, to: number]> = [
  [9 * 60, 14 * 60],
  [17 * 60, 20 * 60 + 30],
];
const SLOTS_PER_DAY = 127;
const MIDDAY = 13 * 60 + 56;
const CLOSING = 20 * 60 + 24;
const PAYMENTS = ["cash", "cash", "card", "card", "bizum"] as const;

type Dice = (below: number) => number;

/** Repeatable "random" whole numbers from 0 to below - 1. */
function diceFor(key: string): Dice {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

function uuid(dice: Dice): string {
  const hex = Array.from({ length: 4 }, () => dice(4294967296).toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

const euros = (cents: number): string => (cents / 100).toFixed(2);

/** Milliseconds of a Madrid wall-clock minute of `day` (the shops are shut when clocks change). */
function madridTime(day: string, minutes: number): number {
  const noon = Date.parse(`${day}T12:00:00Z`);
  const offsetHours = madridParts(new Date(noon)).hour - 12;
  return Date.parse(`${day}T00:00:00Z`) + (minutes - offsetHours * 60) * 60_000;
}

export const isClosed = (events: readonly DemoEvent[], day: string): boolean => events.some((e) => e.closed && e.date === day);

/** The latest day whose shops have already opened at `now`. Until the next opening it is "the current day". */
export function currentTradingDay(events: readonly DemoEvent[], now: number): string {
  let day = madridParts(new Date(now)).date;
  while (isClosed(events, day) || madridTime(day, OPENING[0][0]) > now) day = addDays(day, -1);
  return day;
}

/** How busy `day` is for a product, the way the buying advisor expects it. */
export function dayFactor(events: readonly DemoEvent[], day: string, product: Pick<DemoProduct, "id" | "category">): number {
  const weekday = weekdayOf(day);
  const base = weekday === 5 || weekday === 6 ? 1.3 : weekday === 1 || weekday === 2 ? 0.85 : 1;
  let fiesta = 1;
  for (let ahead = 0; ahead <= 4; ahead++) {
    const date = addDays(day, ahead);
    for (const e of events) {
      if (e.date !== date) continue;
      const affects = e.productIds.includes(product.id) || e.categories.includes(product.category) || (e.productIds.length === 0 && e.categories.length === 0);
      if (affects) fiesta = Math.max(fiesta, 1 + (e.multiplier - 1) * (1 - 0.12 * ahead));
    }
  }
  return base * fiesta;
}

export interface TradeSlot {
  /** When it happens (epoch ms). */
  at: number;
  rows: TradeRows;
}

/** Everything that happens from `history` days before `current` to the end of it, slot by slot. */
export function* tradeUpTo(data: DemoShopData, current: string, history = HISTORY_DAYS): Generator<TradeSlot, void> {
  const { shops, products, events } = data;
  const n = products.length;
  // Grams in each shop, and what left it today: index shop * n + product.
  const stock = new Array<number>(shops.length * n).fill(0);
  let ledgerId = 0;

  const first = addDays(current, -history);

  for (let day = first; day <= current; day = addDays(day, 1)) {
    if (isClosed(events, day)) continue;
    const dice = diceFor(`huerta-demo ${day}`);
    const wentOut = new Array<number>(stock.length).fill(0);
    const demand = products.map((p) => p.dailyGrams * dayFactor(events, day, p));
    // Running weight of each product's purchases: a ticket line draws from it.
    const weights: number[] = [];
    products.forEach((p, i) => weights.push((weights[i - 1] ?? 0) + ((demand[i] / p.basketGrams) * (70 + dice(61))) / 100));
    const total = weights[n - 1] ?? 0;
    const ticketsPerSlot = total / 3 / SLOTS_PER_DAY;
    // Today's problem cases: 0 sells out at midday, 1 goes below zero, 2 and 3 sell out at closing.
    const cases = Array.from({ length: 4 }, () => ({ product: dice(n), shop: dice(shops.length) }));

    let rows = emptyRows();
    let at = "";
    const move = (shop: number, product: number, grams: number, type: string, reference: string, note: string | null) => {
      stock[shop * n + product] += grams;
      if (grams < 0) wentOut[shop * n + product] -= grams;
      rows.inventory_ledger.push([++ledgerId, shops[shop].id, products[product].id, grams, type, reference, note, at]);
    };
    const sell = (shop: number, payment: string, lines: ReadonlyArray<{ product: number; grams: number; cents: number }>) => {
      const saleId = uuid(dice);
      let totalCents = 0;
      for (const line of lines) {
        const p = products[line.product];
        const itemId = uuid(dice);
        const lineCents = Math.floor((line.grams * line.cents + 500) / 1000);
        totalCents += lineCents;
        rows.sale_items.push([itemId, saleId, p.id, line.grams, euros(line.cents), trueCost(p).toFixed(4), euros(lineCents), at, euros(p.priceCents)]);
        move(shop, line.product, -line.grams, "sale", itemId, null);
      }
      rows.sales.push([saleId, shops[shop].id, euros(totalCents), payment, at, at]);
    };
    const waste = (shop: number, product: number, grams: number) => move(shop, product, -grams, "spoilage", uuid(dice), null);
    const isCase = (shop: number, product: number) => cases.some((c) => c.shop === shop && c.product === product);

    const morning = () => {
      at = new Date(madridTime(day, OPENING[0][0] - 30)).toISOString();
      products.forEach((p, i) => {
        // Best sellers are bought fresh, for today and most of tomorrow. The rest keep enough for
        // today and a crate over, and what runs low waits until it would not last the day. One in
        // five of what sold out was not to be had this morning. The history starts with one product
        // in eight low. Today's problem cases get no delivery.
        const fresh = demand[i] >= p.crateGrams;
        const enough = fresh ? demand[i] * 1.7 : Math.max(demand[i] * 1.45, p.basketGrams * 2);
        const crates = shops.map((_, s) => {
          const left = stock[s * n + i];
          if (isCase(s, i) || (day > first && left < 100 && dice(5) === 0)) return 0;
          const low = day > first ? left < p.crateGrams : dice(8) === 0;
          return Math.min(100, Math.max(0, Math.ceil((enough + (fresh || low ? 0 : p.crateGrams) - left) / p.crateGrams)));
        });
        const bought = crates.reduce((a, b) => a + b, 0);
        if (bought === 0) return;
        const [invoiceId, lineId] = [uuid(dice), uuid(dice)];
        const markup = Math.min(999.99, (p.priceCents / 100 / trueCost(p) - 1) * 100).toFixed(2);
        rows.invoices.push([invoiceId, data.supplierId, day, "manual", "published", at, at]);
        rows.invoice_lines.push([lineId, invoiceId, data.supplierId, p.id, p.name, bought, bought, bought * p.crateGrams, p.cost, markup, euros(p.priceCents), p.isPromo, "published", at, at, at]);
        crates.forEach((count, s) => {
          if (count === 0) return;
          const eventId = uuid(dice);
          rows.unloading_events.push([eventId, lineId, shops[s].id, count, at, at]);
          move(s, i, count * p.crateGrams, "unloading", eventId, `invoice_line:${lineId}`);
        });
      });
      // What the problem cases have over goes to another shop, in whole crates.
      for (const c of cases) {
        const p = products[c.product];
        const crates = Math.floor((stock[c.shop * n + c.product] - demand[c.product] * 0.6) / p.crateGrams);
        if (crates < 1 || shops.length < 2) continue;
        const to = (c.shop + 1 + dice(shops.length - 1)) % shops.length;
        const id = uuid(dice);
        const grams = crates * p.crateGrams;
        rows.stock_transfers.push([id, shops[c.shop].id, shops[to].id, p.id, crates, grams, "approved", at, at, `Caja ${shops[to].name}`]);
        move(c.shop, c.product, -grams, "transfer_out", id, `Traspaso a tienda ${shops[to].id}`);
        move(to, c.product, grams, "transfer_in", id, `Traspaso desde tienda ${shops[c.shop].id}`);
      }
      // Two requests wait for the owner: a shop that runs low asks one that has crates to spare.
      if (day === current) {
        const start = dice(n);
        const asked = shops.flatMap((_, to) =>
          products.flatMap((__, k) => {
            const i = (start + k) % n;
            const from = shops.findIndex((___, s) => stock[s * n + i] >= products[i].crateGrams * 3);
            return from >= 0 && stock[to * n + i] < products[i].crateGrams ? [{ k, i, from, to }] : [];
          }),
        );
        asked.sort((a, b) => a.k - b.k);
        for (const [crates, { i, from, to }] of asked.filter((r, at) => asked.findIndex((o) => o.i === r.i) === at).slice(0, 2).entries()) {
          const p = products[i];
          rows.stock_transfers.push([uuid(dice), shops[from].id, shops[to].id, p.id, 1 + crates, (1 + crates) * p.crateGrams, "pending", at, null, `Caja ${shops[to].name}`]);
        }
      }
    };

    const customers = () => {
      shops.forEach((_, s) => {
        const tickets = Math.floor(ticketsPerSlot) + (dice(1000) < (ticketsPerSlot % 1) * 1000 ? 1 : 0);
        for (let t = 0; t < tickets; t++) {
          const lines: { product: number; grams: number; cents: number }[] = [];
          const taken = new Map<number, number>();
          for (let l = 1 + dice(5); l > 0; l--) {
            const drawn = (dice(1_000_000) / 1_000_000) * total;
            const i = Math.max(0, weights.findIndex((w) => w > drawn));
            const left = stock[s * n + i] - (taken.get(i) ?? 0);
            const grams = Math.min(Math.max(5, 5 * Math.round((products[i].basketGrams * (50 + dice(111))) / 500)), left);
            if (grams < 5) continue;
            taken.set(i, (taken.get(i) ?? 0) + grams);
            lines.push({ product: i, grams, cents: products[i].priceCents });
          }
          const payment = PAYMENTS[dice(PAYMENTS.length)];
          if (lines.length > 0) sell(s, payment, lines);
        }
      });
    };

    const problems = (closing: boolean) => {
      // Sell-outs leave 0 to 95 g; the second case is sold 200 g or more past zero.
      cases.forEach((c, k) => {
        if (closing !== k >= 2) return;
        const left = stock[c.shop * n + c.product];
        const grams = k === 1 ? Math.max(left, 0) + 200 + 5 * dice(140) : left - 5 * dice(20);
        if (grams >= 5 && grams <= 100_000) sell(c.shop, "card", [{ product: c.product, grams, cents: products[c.product].priceCents }]);
      });
      // A till that still has yesterday's price.
      const [oldShop, oldFrom] = [dice(shops.length), dice(n)];
      const oldProduct = products.map((_, k) => (oldFrom + k) % n).find((i) => stock[oldShop * n + i] >= products[i].basketGrams);
      if (oldProduct !== undefined) {
        const p = products[oldProduct];
        sell(oldShop, "cash", [{ product: oldProduct, grams: 5 * Math.floor(p.basketGrams / 5), cents: p.priceCents + 10 }]);
      }
      // Waste: a little of a few things in every shop (under 500 g and a third of what there is), and one bad case.
      shops.forEach((_, s) => {
        for (let k = 0; k < 3; k++) {
          const [i, grams] = [dice(n), 50 + 5 * dice(70)];
          if (stock[s * n + i] >= grams * 3) waste(s, i, grams);
        }
      });
      const [badShop, badFrom, badPercent] = [dice(shops.length), dice(n), 6 + dice(5)];
      for (let k = 0; k < n; k++) {
        const i = (badFrom + k) % n;
        const left = stock[badShop * n + i];
        // Opening + received of the day = what is left plus what went out.
        const grams = 5 * Math.ceil(Math.max(500, ((left + wentOut[badShop * n + i]) * badPercent) / 100) / 5);
        if (isCase(badShop, i) || left < grams || grams > 100_000) continue;
        waste(badShop, i, grams);
        break;
      }
    };

    for (const [from, to] of OPENING) {
      for (let minute = from; minute < to; minute += SLOT_MINUTES) {
        const slot = madridTime(day, minute);
        rows = emptyRows();
        if (minute === OPENING[0][0]) morning();
        at = new Date(slot).toISOString();
        customers();
        if (minute === MIDDAY || minute === CLOSING) problems(minute === CLOSING);
        yield { at: slot, rows };
      }
    }
  }
}

/** Cost with 4 % IVA + 0,5 % recargo, 4 decimals (private.true_cost_per_kg). */
function trueCost(p: Pick<DemoProduct, "cost">): number {
  return Math.floor((Math.round(p.cost * 100) * 10_450 + 50) / 100) / 10_000;
}

/** `rows` as COPY text: tab-separated, \N for null. No value has a tab, newline or backslash. */
export function copyText(rows: readonly Cell[][]): string {
  return rows.map((row) => row.map((cell) => (cell === null ? "\\N" : String(cell))).join("\t")).join("\n") + "\n";
}
