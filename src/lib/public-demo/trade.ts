import { trueCost } from "../money";
import { addDays, madridParts } from "../time";
import { gramsOfQuarters } from "../closing/count-draft";
import { countDay, quartersFound } from "./count-day";
import { AFTERNOON, dayNumber, diceFor, OPENING, productDays, SLOTS, type DemoEvent, type DemoProduct, type ProductDay } from "./product-day";

/**
 * The invented trade of the public demo: a pure function of the catalogue, the holiday calendar
 * and the day. The same day always gives the same rows, so every server instance shows the same
 * shop, any day of any year can be made on the spot, and a day that is over stays as it was
 * (./product-day.ts says how, tests/public-demo/past-days.test.ts checks every day).
 *
 * Trade follows the real calendar (closed days have nothing), 09:00-14:00 and 17:00-20:30:
 * Friday and Saturday +30 %, Monday and Tuesday -15 %, and more in the days before a fiesta. Each
 * open morning the shops restock; at midday and at closing there is waste, a sell-out or two and a
 * sale at an old price, so that there is something to look at when closing the day. No shop's stock
 * goes below zero. Weights are multiples of 5 g.
 *
 * Tienda 3 sells on its own scale: what its customers buy makes its takings and nothing else, no
 * ticket and no ledger row (./evenings.ts types the total).
 *
 * Tienda 3 also counts what is left of a few products at each closing, which is what "Compra" works its use out
 * from (countDay), and one evening in five days Tienda 2 counts "nada" by mistake (./product-day.ts).
 *
 * The rows are what record_sale, create_manual_item + publish_invoice_lines, record_spoilage and
 * the transfer functions would have written (tests/public-demo/shop.test.ts checks it). What the
 * shops had before the first day is written as counted, the evening before.
 */

export interface DemoShopData {
  shops: ReadonlyArray<{ id: number; name: string }>;
  products: readonly DemoProduct[];
  events: readonly DemoEvent[];
  /** Their ids, by name. */
  suppliers: Readonly<Record<string, string>>;
}

/** Who sells what: an invoice has only products of its supplier's categories. The names are those of supabase/demo/catalogue.sql. */
export const SUPPLIER_OF: Readonly<Record<string, string>> = {
  Fruta: "Frutas Valdecierzo S.L.",
  Hortaliza: "Hortalizas Riomolinar S.A.",
  Verdura: "Hortalizas Riomolinar S.A.",
  "Frutos Secos": "Secos y Legumbres Peñazafrán S.L.",
  Otros: "Secos y Legumbres Peñazafrán S.L.",
};

/** The number of a supplier's invoice of `day` ("2026/1187"): they start again each year. */
export const invoiceNumberOn = (day: string): number => 104 + 3 * Math.round((Date.parse(day) - Date.parse(`${day.slice(0, 4)}-01-01`)) / 86_400_000);

/** Tables in the order their rows must be loaded, with the columns of each row. */
export const TRADE_COLUMNS = {
  invoices: "id, supplier_id, invoice_date, source, status, created_at, updated_at",
  invoice_lines:
    "id, invoice_id, supplier_id, product_id, raw_product_name, crates_bought, crates_unloaded, total_weight_grams, cost_per_kg, iva_percent, markup_percent, final_retail_price_per_kg, is_promo, status, created_at, updated_at, published_at",
  unloading_events: "id, invoice_line_id, shop_id, confirmed_crates, created_at, posted_to_ledger_at",
  stock_transfers: "id, from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, status, requested_at, resolved_at, requested_by",
  sales: "id, shop_id, total_amount, payment_method, created_at, received_at",
  sale_items: "id, sale_id, product_id, grams_sold, price_per_kg_snapshot, cost_per_kg_snapshot, line_total, created_at, list_price_per_kg",
  inventory_ledger: "id, shop_id, product_id, grams_delta, movement_type, reference_id, note, created_at",
  stock_counts: "id, event_id, shop_id, product_id, counted_at, closing_day, grams, quarters, doubtful, created_at",
} as const;

export type TradeTable = keyof typeof TRADE_COLUMNS;
type Cell = string | number | boolean | null;
export type TradeRows = Record<TradeTable, Cell[][]>;

export const emptyRows = (): TradeRows => ({ invoices: [], invoice_lines: [], unloading_events: [], stock_transfers: [], sales: [], sale_items: [], inventory_ledger: [], stock_counts: [] });

/** History shown before the current day. */
export const HISTORY_DAYS = 7;
/** When the delivery is in the shops, and when the two requests for the manager were made: before the doors open. */
const DELIVERED_AT = 8 * 60 + 30;
const ASKED_AT = [8 * 60 + 42, 8 * 60 + 55] as const;
const COUNTED_AT = 21 * 60;
const PAYMENTS = ["cash", "cash", "card", "card", "bizum"] as const;

/** Every row has a number, that of its row in the ledger: the day's own, wherever the history starts. */
const NUMBERS_A_DAY = 10_000;

/** Looks random, and is never the same twice: it ends in the row's number. */
function idOf(kind: string, number: number): string {
  const dice = diceFor(`${kind} ${number}`);
  const part = () => dice(65_536).toString(16).padStart(4, "0");
  return `${part()}${part()}-${part()}-4${part().slice(1)}-8${part().slice(1)}-${number.toString(16).padStart(12, "0")}`;
}

const euros = (cents: number): string => (cents / 100).toFixed(2);

/** Milliseconds of a Madrid wall-clock minute of `day` (the shops are shut when clocks change). */
export function madridTime(day: string, minutes: number): number {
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

/** The shop that sells on its own scale (supabase/demo/catalogue.sql). */
export const SCALE_SHOP = 3;

/** What Tienda 3 counts under "Qué queda" each evening: its best sellers. By their names. */
export const TIENDA_3_COUNTS = ["Plátano de Canarias", "Tomate Daniela", "Naranja", "Manzana Golden", "Patata", "Lechuga"] as const;
/** When somebody taps in the counts: Tienda 2's mistake as the doors close, Tienda 3's as part of its evening. */
const ODD_COUNTED_AT = 20 * 60 + 30;
const SHELVES_COUNTED_AT = 20 * 60 + 45;

/** What a shop took on a day, in cents. */
export interface DayTakings {
  shop: number;
  cents: number;
  card: number;
  bizum: number;
}

export interface TradeSlot {
  /** When it happens (epoch ms). */
  at: number;
  rows: TradeRows;
  /** With the last slot of a day: what each shop took in the whole of it. */
  closing?: { day: string; takings: DayTakings[]; counts: Pick<TradeRows, "stock_counts" | "inventory_ledger"> };
}

/** What Tienda 3 writes down as waste on every day of trade: by its name, when, how much and how it was measured. */
const SCALE_SHOP_WASTE = [
  { name: "Plátano de Canarias", minute: 13 * 60 + 56, grams: 3_000, note: "Peso escrito a mano" },
  { name: "Lechuga", minute: 20 * 60 + 24, grams: 2_500, note: "Estimado en cajas" },
] as const;

type Line = { product: DemoProduct; slot: number; grams: number; cents: number };
interface Ticket {
  shop: number;
  slot: number;
  payment: string;
  lines: Line[];
}

/** What a shop sells in a day, as tickets: each takes one to five of the purchases that follow one another. */
function ticketsOf(day: string, shop: number, lives: readonly ProductDay[]): Ticket[] {
  const dice = diceFor(`${day} tickets ${shop}`);
  const bought = lives.flatMap(({ product, taken }) =>
    taken.flatMap(({ shop: where, slot, grams, cents }) => (where === shop && cents !== null ? [{ product, slot, grams, cents, place: dice(1_000) }] : [])),
  );
  bought.sort((a, b) => a.slot - b.slot || a.place - b.place);
  const tickets: Ticket[] = [];
  let lines: Line[] = [];
  let most = 0;
  for (const line of bought) {
    const [before] = lines;
    if (!before || lines.length >= most || before.slot >= AFTERNOON !== line.slot >= AFTERNOON || lines.some((l) => l.product === line.product)) {
      lines = [];
      most = 1 + dice(5);
      tickets.push({ shop, slot: line.slot, payment: PAYMENTS[dice(PAYMENTS.length)], lines });
    }
    lines.push(line);
    tickets[tickets.length - 1].slot = line.slot;
  }
  return tickets;
}

interface Request {
  product: DemoProduct;
  from: number;
  to: number;
  crates: number;
}

/**
 * Two requests for the manager: a shop asks for what it has least of for the day, from the shop with
 * most. That one still has it when it closes, and a few baskets over, so they can be approved at any
 * hour. Never for something that was moved between shops that morning.
 */
function requestsOf(lives: readonly ProductDay[]): Request[] {
  const wanted = lives.flatMap(({ product, demand, moved, opens, closes }) => {
    const [to, , from] = opens.map((_, shop) => shop).sort((a, b) => opens[a] - opens[b]);
    const spare = Math.floor((closes[from] - 3 * product.basketGrams) / product.crateGrams);
    return moved || opens[to] >= product.crateGrams || spare < 1 ? [] : [{ product, from, to, spare, lasts: opens[to] / demand }];
  });
  wanted.sort((a, b) => a.lasts - b.lasts);
  return wanted.slice(0, ASKED_AT.length).map(({ product, from, to, spare }, k) => ({ product, from, to, crates: Math.min(1 + k, spare) }));
}

/** Everything that happens from `history` days before `current` to the end of it, slot by slot. */
export function* tradeUpTo({ shops, products, events, suppliers }: DemoShopData, current: string, history = HISTORY_DAYS): Generator<TradeSlot, void> {
  const trade = productDays(products, events, shops.length);
  const first = addDays(current, -history);
  const left = trade.products.map((p) => trade.stockBefore(p, first));

  let rows = emptyRows();
  let number = 0;
  /** The ledger's sum so far, by shop and product: what a count is written against. */
  const record = new Map<string, number>();
  const move = (shop: number, p: DemoProduct, grams: number, type: string, reference: string | null, note: string | null, at: string) => {
    record.set(`${shop} ${p.id}`, (record.get(`${shop} ${p.id}`) ?? 0) + grams);
    rows.inventory_ledger.push([++number, shops[shop].id, p.id, grams, type, reference, note, at]);
  };
  /** With this number a row goes into the ledger next. */
  const next = () => number + 1;

  // What was there before the history begins.
  const before = addDays(first, -1);
  number = dayNumber(before) * NUMBERS_A_DAY;
  const countedAt = new Date(madridTime(before, COUNTED_AT)).toISOString();
  // What Tienda 3 counted that evening is what it counts every evening: the same whether the history begins here or earlier.
  const counts3 = (p: DemoProduct, shop: number) => shops[shop].id === SCALE_SHOP && (TIENDA_3_COUNTS as readonly string[]).includes(p.name);
  trade.products.forEach((p, i) =>
    left[i].forEach((left, shop) => {
      const grams = counts3(p, shop) ? gramsOfQuarters(quartersFound(left, p.crateGrams), p.crateGrams) : left;
      if (grams !== 0) move(shop, p, grams, "count", null, "recuento", countedAt);
    }),
  );

  for (let day = first; day <= current; day = addDays(day, 1)) {
    if (trade.isClosed(day)) continue;
    number = dayNumber(day) * NUMBERS_A_DAY;
    const lives = trade.products.flatMap((p, i) => {
      if (!trade.inSeason(p, day)) return [];
      const life = trade.live(p, day, left[i]);
      left[i] = life.closes;
      return [life];
    });

    const morning = new Date(madridTime(day, DELIVERED_AT)).toISOString();
    for (const { product: p, crates, moved } of lives) {
      const bought = crates.reduce((a, b) => a + b, 0);
      if (bought > 0) {
        const [invoiceId, lineId] = [idOf("invoice", next()), idOf("line", next())];
        const markup = Math.min(999.99, (p.priceCents / 100 / trueCost(p.cost, p.iva) - 1) * 100).toFixed(2);
        const supplier = suppliers[SUPPLIER_OF[p.category]];
        rows.invoices.push([invoiceId, supplier, day, "manual", "published", morning, morning]);
        rows.invoice_lines.push([lineId, invoiceId, supplier, p.id, p.name, bought, bought, bought * p.crateGrams, p.cost, p.iva, markup, euros(p.priceCents), p.isPromo, "published", morning, morning, morning]);
        crates.forEach((count, shop) => {
          if (count === 0) return;
          const eventId = idOf("unloading", next());
          rows.unloading_events.push([eventId, lineId, shops[shop].id, count, morning, morning]);
          move(shop, p, count * p.crateGrams, "unloading", eventId, `invoice_line:${lineId}`, morning);
        });
      }
      if (moved) {
        const { from, to } = moved;
        const [id, grams] = [idOf("transfer", next()), moved.crates * p.crateGrams];
        rows.stock_transfers.push([id, shops[from].id, shops[to].id, p.id, moved.crates, grams, "approved", morning, morning, `Caja ${shops[to].name}`]);
        move(from, p, -grams, "transfer_out", id, `Traspaso a tienda ${shops[to].id}`, morning);
        move(to, p, grams, "transfer_in", id, `Traspaso desde tienda ${shops[from].id}`, morning);
      }
    }
    // They wait until the shops open again. What nobody has answered by then is turned down: nothing moves.
    const answered = day === current ? null : new Date(madridTime(trade.nextOpen(day), OPENING[0][0])).toISOString();
    requestsOf(lives).forEach(({ product: p, from, to, crates }, k) => {
      const id = idOf("request", (dayNumber(day) + 1) * NUMBERS_A_DAY - 1 - k); // no row in the ledger: the day's last numbers
      const askedAt = new Date(madridTime(day, ASKED_AT[k])).toISOString();
      rows.stock_transfers.push([id, shops[from].id, shops[to].id, p.id, crates, crates * p.crateGrams, answered ? "rejected" : "pending", askedAt, answered, `Caja ${shops[to].name}`]);
    });

    const sold: Ticket[][] = SLOTS.map(() => []);
    const takings = shops.map(({ id }): DayTakings => ({ shop: id, cents: 0, card: 0, bizum: 0 }));
    for (const shop of shops.keys()) {
      for (const ticket of ticketsOf(day, shop, lives)) {
        const cents = ticket.lines.reduce((sum, line) => sum + Math.floor((line.grams * line.cents + 500) / 1000), 0);
        takings[shop].cents += cents;
        if (ticket.payment !== "cash") takings[shop][ticket.payment === "card" ? "card" : "bizum"] += cents;
        if (shops[shop].id !== SCALE_SHOP) sold[ticket.slot].push(ticket);
      }
    }
    const thrownAway = lives.flatMap(({ product, taken }) => taken.filter((t) => t.cents === null).map((t) => ({ ...t, product })));
    const midnight = madridTime(day, 0);
    for (const [slot, minute] of SLOTS.entries()) {
      const at = midnight + minute * 60_000;
      const now = new Date(at).toISOString();
      for (const { shop, payment, lines } of sold[slot]) {
        const saleId = idOf("sale", next());
        let totalCents = 0;
        for (const { product: p, grams, cents } of lines) {
          const itemId = idOf("item", next());
          const lineCents = Math.floor((grams * cents + 500) / 1000);
          totalCents += lineCents;
          rows.sale_items.push([itemId, saleId, p.id, grams, euros(cents), trueCost(p.cost, p.iva).toFixed(4), euros(lineCents), now, euros(p.priceCents)]);
          move(shop, p, -grams, "sale", itemId, null, now);
        }
        rows.sales.push([saleId, shops[shop].id, euros(totalCents), payment, now, now]);
      }
      for (const { shop, product, grams } of thrownAway.filter((t) => t.slot === slot)) move(shop, product, -grams, "spoilage", idOf("waste", next()), null, now);
      const scaleShop = shops.findIndex((s) => s.id === SCALE_SHOP);
      for (const { name, grams, note } of SCALE_SHOP_WASTE.filter((w) => w.minute === minute)) {
        // Only of what the shop had twice as much of that morning.
        const life = lives.find((l) => l.product.name === name);
        if (scaleShop >= 0 && life && life.opens[scaleShop] >= 2 * grams) move(scaleShop, life.product, -grams, "spoilage", idOf("waste", next()), note, now);
      }
      if (slot < SLOTS.length - 1) {
        yield { at, rows };
        rows = emptyRows();
        continue;
      }
      // The counts of the evening are written apart, with the rest of the evening (./evenings.ts).
      const slotRows = rows;
      rows = emptyRows();
      /** Writes the counts and their ledger rows into `rows`. */
      const count = (shop: number, minute: number, list: ReadonlyArray<{ product: DemoProduct; record: number; found?: number }>, odd?: string): Cell[][] => {
        const countedOn = new Date(midnight + minute * 60_000).toISOString();
        const made = countDay({ shop: shops[shop].id, day, at: countedOn, odd, products: list.map(({ product, record: held, found }) => ({ id: product.id, crate: product.crateGrams, record: held, found })) });
        for (const [, product, grams, , reference] of made.inventory_ledger) {
          move(shop, list.find((l) => l.product.id === product)!.product, Number(grams), "count", String(reference), null, countedOn);
        }
        return made.stock_counts;
      };
      // Tienda 2's first: its row is numbered as part of the day, and how many rows Tienda 3's counts need depends on
      // where the history begins (a count that agrees writes none).
      for (const { product, odd } of lives) {
        const held = odd ? (record.get(`${odd.shop} ${product.id}`) ?? 0) : 0;
        if (odd && held > 0) rows.stock_counts.push(...count(odd.shop, ODD_COUNTED_AT, [{ product, record: held }], product.id));
      }
      const oddRows = rows;
      rows = emptyRows();
      const theirs = scaleShop < 0 ? [] : lives.filter((l) => (TIENDA_3_COUNTS as readonly string[]).includes(l.product.name));
      const counted = theirs.length === 0 ? [] : count(scaleShop, SHELVES_COUNTED_AT, theirs.map((l) => ({ product: l.product, record: record.get(`${scaleShop} ${l.product.id}`) ?? 0, found: l.closes[scaleShop] })));
      yield { at, rows: slotRows, closing: { day, takings, counts: { stock_counts: counted, inventory_ledger: rows.inventory_ledger } } };
      if (oddRows.stock_counts.length > 0) yield { at: midnight + ODD_COUNTED_AT * 60_000, rows: oddRows };
      rows = emptyRows();
    }
  }
}

/** `rows` as COPY text: tab-separated, \N for null. No value has a tab, newline or backslash. */
export function copyText(rows: readonly Cell[][]): string {
  return rows.map((row) => row.map((cell) => (cell === null ? "\\N" : String(cell))).join("\t")).join("\n") + "\n";
}
