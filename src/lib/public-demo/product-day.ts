import type { IvaRate } from "../contracts";
import { addDays, weekdayOf } from "../time";

/**
 * One product on one day in the public demo: what comes in the morning, who takes how much and when,
 * and what is left in each shop. ./trade.ts puts the products of a day together.
 *
 * A day that is over must never change, although every server makes it again, each morning from a
 * later starting point. So:
 * - every kind of event has a random sequence of its own, named after the day and the product: one
 *   event more or less moves nothing else;
 * - what a product does depends on no other product (only the day's few special cases are shared out);
 * - nothing is carried on for ever. On one evening in three weeks a product is counted: each shop
 *   closes with an amount that only the day decides. Whoever starts there finds the same stock as
 *   whoever started earlier, so nobody ever has to start further back.
 */

export interface DemoProduct {
  id: string;
  name: string;
  category: string;
  priceCents: number;
  crateGrams: number;
  /** Invoice cost €/kg, before tax. */
  cost: number;
  /** Its IVA rate. */
  iva: IvaRate;
  dailyGrams: number;
  basketGrams: number;
  isPromo: boolean;
  /** The months it is in season; null all year. */
  months: readonly number[] | null;
}

export interface DemoEvent {
  date: string;
  multiplier: number;
  categories: readonly string[];
  productIds: readonly string[];
  closed: boolean;
}

/** Some of a product leaves a shop: with a customer, or for the bin (no price). */
export interface Taken {
  /** Place in the list of shops. */
  shop: number;
  /** Place in SLOTS. */
  slot: number;
  grams: number;
  cents: number | null;
}

/** Lists of numbers are by shop, in grams unless they say crates. */
export interface ProductDay {
  product: DemoProduct;
  /** What the shop would sell on such a day. */
  demand: number;
  /** Crates that came before the doors opened. */
  crates: number[];
  /** What one shop had too much of and gave to another that morning. */
  moved: { from: number; to: number; crates: number } | null;
  opens: number[];
  /** Shop by shop, in the order of the day. */
  taken: Taken[];
  closes: number[];
  /** A shop counts "nada" that evening, with this much on record. `closes` is 0 there. */
  odd: { shop: number; record: number } | null;
}

const SLOT_MINUTES = 4;
/** Opening hours, in minutes of the day. */
export const OPENING: ReadonlyArray<readonly [from: number, to: number]> = [
  [9 * 60, 14 * 60],
  [17 * 60, 20 * 60 + 30],
];
/** The minutes of the day at which something happens in the shops. */
export const SLOTS: readonly number[] = OPENING.flatMap(([from, to]) => Array.from({ length: Math.ceil((to - from) / SLOT_MINUTES) }, (_, i) => from + i * SLOT_MINUTES));
const MIDDAY = SLOTS.indexOf(13 * 60 + 56);
export const AFTERNOON = SLOTS.indexOf(17 * 60);
const CLOSING = SLOTS.indexOf(20 * 60 + 24);
const TWO_HOURS = 120 / SLOT_MINUTES;

/**
 * One evening in five days somebody in Tienda 2 counts "nada" of a product of which far too much had been
 * delivered that morning: the count "Compra" says cannot be right. From then on the shop has none of it, so the
 * record and the shop go on agreeing until somebody takes the count back.
 */
export const ODD_COUNT = { name: "Tomate Daniela", shop: 1, everyDays: 5, extraGrams: 40_000 } as const;

/** With the week that is shown and a holiday or two, inside the 40 days of calendar that engine.ts reads. */
const COUNTED_EVERY_DAYS = 21;

type Dice = (below: number) => number;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Repeatable "random" whole numbers from 0 to below - 1: the same name gives the same ones. */
export function diceFor(name: string): Dice {
  let a = hash(name);
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

/** `make`, but only once for each day or name. */
function remember<T>(make: (key: string) => T): (key: string) => T {
  const known = new Map<string, T>();
  return (key) => {
    let value = known.get(key);
    if (value === undefined) known.set(key, (value = make(key)));
    return value;
  };
}

export const dayNumber = remember((day) => Date.parse(day) / 86_400_000);

const total = (list: readonly Taken[]): number => list.reduce((sum, one) => sum + one.grams, 0);

/** Something to look at when closing the day. At most one for each product, and only for products that are sold all year. */
interface Part {
  kind: "sells_out" | "old_price" | "waste";
  shop: number;
  slot: number;
  /** Which of the other shops gets what is too much. */
  other: number;
}

interface Wish extends Taken {
  /** Only if the shop still has this much. */
  atLeast?: number;
}

/** The days of all products, for a number of shops. */
export function productDays(products: readonly DemoProduct[], events: readonly DemoEvent[], shopCount: number) {
  const shops = Array.from({ length: shopCount }, (_, shop) => shop);
  const byName = [...products].sort((a, b) => (a.name < b.name ? -1 : 1));
  const allYear = byName.filter((p) => !p.months);

  const closedDays = new Set(events.filter((e) => e.closed).map((e) => e.date));
  const isClosed = (day: string) => closedDays.has(day);
  const openDay = (step: number) =>
    remember((from) => {
      let day = addDays(from, step);
      while (isClosed(day)) day = addDays(day, step);
      return day;
    });
  const nextOpen = openDay(1);
  const lastOpen = openDay(-1);

  /** The day's own busyness, and the fiestas that are near enough to be felt. */
  const busyness = remember((day) => {
    const weekday = weekdayOf(day);
    const near = Array.from({ length: 5 }, (_, ahead) => ({ date: addDays(day, ahead), weight: 1 - 0.12 * ahead }));
    return {
      base: weekday === 5 || weekday === 6 ? 1.3 : weekday === 1 || weekday === 2 ? 0.85 : 1,
      fiestas: events.flatMap((event) => near.filter((n) => n.date === event.date).map((n) => ({ event, extra: (event.multiplier - 1) * n.weight }))),
    };
  });
  /** What a shop sells of a product on `day`, the way the buying advisor expects it. */
  const demandOf = (p: DemoProduct, day: string): number => {
    const { base, fiestas } = busyness(day);
    let extra = 0;
    for (const { event, extra: more } of fiestas) {
      const affects = event.productIds.includes(p.id) || event.categories.includes(p.category) || (event.productIds.length === 0 && event.categories.length === 0);
      if (affects) extra = Math.max(extra, more);
    }
    return p.dailyGrams * base * (1 + extra);
  };

  const inSeason = (p: DemoProduct, day: string): boolean => !p.months || p.months.includes(Number(day.slice(5, 7)));

  /** The last opening day of each stretch of `everyDays`: decided by the day alone, so a past day never changes. */
  const isOddEvening = (day: string): boolean =>
    Math.floor(dayNumber(nextOpen(day)) / ODD_COUNT.everyDays) > Math.floor(dayNumber(day) / ODD_COUNT.everyDays);

  const oddShopOf = (p: DemoProduct, day: string): number | null => (p.name === ODD_COUNT.name && ODD_COUNT.shop < shopCount && isOddEvening(day) ? ODD_COUNT.shop : null);

  const turnOf = remember((name) => hash(name) % COUNTED_EVERY_DAYS);
  /** Is this the product's evening of the count? One that falls on a holiday waits for the next open day. */
  const isCounted = (p: DemoProduct, day: string): boolean => {
    const due = (dayNumber(day) + turnOf(p.name)) % COUNTED_EVERY_DAYS;
    return due < dayNumber(day) - dayNumber(lastOpen(day));
  };

  /** With how much each shop closes on `day`, when only the day decides it. Null on all other days. */
  const countOf = (p: DemoProduct, day: string): number[] | null => {
    if (!inSeason(p, nextOpen(day))) return shops.map(() => 0); // its last day: all of it goes
    if (!isCounted(p, day)) return null;
    const dice = diceFor(`${day} ${p.name} count`);
    const demand = demandOf(p, day);
    return shops.map(() => 5 * Math.round((demand >= p.crateGrams ? demand * (60 + dice(60)) : p.crateGrams * (30 + dice(100))) / 500));
  };

  /** Who sells out at midday and at closing, who still pays the old price and what is thrown away. No shop sells what it does not have. */
  const partsOf = remember((day) => {
    const dice = diceFor(`${day} parts`);
    const free = allYear.filter((p) => !isCounted(p, day) && !(p.name === ODD_COUNT.name && isOddEvening(day)));
    const brisk = free.filter((p) => p.dailyGrams >= 3_000);
    const parts = new Map<string, Part>();
    const give = (among: readonly DemoProduct[], kind: Part["kind"], slot: number) => {
      const [first, shop, other] = [dice(among.length), dice(shopCount), dice(shopCount - 1)];
      const chosen = among.map((_, k) => among[(first + k) % among.length]).find((p) => !parts.has(p.name));
      // The old price is paid at a till, and the last shop has none: it sells on its own scale.
      const where = kind === "old_price" ? shop % (shopCount - 1) : shop;
      if (chosen) parts.set(chosen.name, { kind, shop: where, slot, other: (where + 1 + other) % shopCount });
    };
    give(free, "sells_out", MIDDAY);
    give(free, "sells_out", CLOSING);
    give(free, "sells_out", CLOSING);
    for (const slot of [MIDDAY, CLOSING]) {
      give(brisk, "old_price", slot);
      give(brisk, "waste", slot);
    }
    return parts;
  });

  /** The day of a product that is in season, from what the shops had left (`left`) the evening before. */
  function live(p: DemoProduct, day: string, left: readonly number[]): ProductDay {
    const dice = (kind: string) => diceFor(`${day} ${p.name} ${kind}`);
    const demand = demandOf(p, day);
    const counted = countOf(p, day);
    const part = partsOf(day).get(p.name);
    const short = part?.kind === "sells_out" ? part : null;
    const oddShop = oddShopOf(p, day);
    const basket = (percent: number) => Math.max(5, 5 * Math.round((p.basketGrams * percent) / 500));

    const buy = dice("customers");
    const expected = ((demand / p.basketGrams) * (70 + buy(61))) / 100;
    const customers = shops.map((shop) => {
      // Twice as many pass by; each buys or not.
      const passing = Math.ceil(expected * 2);
      const count = Array.from({ length: passing }, () => buy(1000) * passing < expected * 1000).filter(Boolean).length;
      return Array.from({ length: count }, (): Wish => ({ shop, slot: buy(SLOTS.length), grams: basket(50 + buy(111)), cents: p.priceCents }));
    });
    if (part?.kind === "old_price") customers[part.shop].push({ shop: part.shop, slot: part.slot, grams: basket(100), cents: p.priceCents + 10 });

    // Best sellers are bought fresh, for today and most of tomorrow. The rest keep enough for today and
    // a crate over, and what runs low waits until it would not last the day. One in three of what sold
    // out was not to be had this morning. Who is to sell out gets nothing.
    const comes = dice("delivery");
    const fresh = demand >= p.crateGrams;
    const enough = fresh ? demand * 1.8 : Math.max(demand * 1.55, p.basketGrams * 2);
    const crates = shops.map((shop) => {
      const [has, nowhere] = [left[shop], comes(3) === 0];
      const needs = (grams: number) => Math.min(100, Math.max(0, Math.ceil((grams - has) / p.crateGrams)));
      if (oddShop === shop) return needs(enough + ODD_COUNT.extraGrams);
      if (counted) return needs(total(customers[shop]) + counted[shop]);
      // A best seller is never sold out for want of a delivery: it is bought every day.
      if (short?.shop === shop || (!fresh && nowhere && has < 100)) return 0;
      return needs(enough + (fresh || has < p.crateGrams ? 0 : p.crateGrams));
    });
    const stock = shops.map((shop) => left[shop] + crates[shop] * p.crateGrams);

    // What it has over goes to another shop, in whole crates.
    let moved: ProductDay["moved"] = null;
    const over = short ? Math.floor((stock[short.shop] - demand * 0.6) / p.crateGrams) : 0;
    if (short && over > 0) {
      moved = { from: short.shop, to: short.other, crates: over };
      stock[moved.from] -= over * p.crateGrams;
      stock[moved.to] += over * p.crateGrams;
    }
    const opens = [...stock];

    const more = dice("more customers");
    /** Between them they take exactly `grams`, until `slot`. */
    const moreCustomers = (shop: number, grams: number, from: number, slot: number) => {
      const somebody = customers[shop].find((c) => c.slot <= slot);
      if (somebody && grams > 0 && grams < p.basketGrams / 2) {
        somebody.grams += grams;
        return;
      }
      for (let rest = grams; rest > 0; ) {
        const takes = rest < p.basketGrams * 1.5 ? rest : basket(60 + more(81));
        customers[shop].push({ shop, slot: from + more(slot - from + 1), grams: takes, cents: p.priceCents });
        rest -= takes;
      }
    };
    if (counted) for (const shop of shops) if (shop !== oddShop) moreCustomers(shop, stock[shop] - total(customers[shop]) - counted[shop], AFTERNOON, CLOSING);
    if (short) {
      const crumbs = 5 * more(20);
      const before = customers[short.shop].filter((c) => c.slot <= short.slot);
      moreCustomers(short.shop, stock[short.shop] - total(before) - crumbs, short.slot - TWO_HOURS, short.slot);
    }

    // A little of a few things goes in the bin (under 500 g and a third of what there is), and two bad cases a day.
    const bin = dice("waste");
    const waste = shops.flatMap((shop): Wish[] => {
      const [some, slot, grams] = [bin(20) === 0, bin(2) === 0 ? MIDDAY : CLOSING, 50 + 5 * bin(70)];
      return some && !part && !counted ? [{ shop, slot, grams, cents: null, atLeast: 3 * grams }] : [];
    });
    if (part?.kind === "waste") {
      const grams = 5 * Math.ceil(Math.max(500, (opens[part.shop] * (6 + bin(5))) / 100) / 5);
      waste.push({ shop: part.shop, slot: part.slot, grams, cents: null });
    }

    const taken: Taken[] = [];
    for (const shop of shops) {
      for (const wish of [...customers[shop], ...waste.filter((w) => w.shop === shop)].sort((a, b) => a.slot - b.slot)) {
        const has = stock[shop];
        // A customer takes what there is, unless it is only crumbs.
        const enoughFor = wish.cents === null ? (wish.atLeast ?? wish.grams) : Math.min(100, wish.grams);
        if (has < enoughFor) continue;
        const grams = Math.min(wish.grams, has);
        stock[shop] -= grams;
        taken.push({ shop, slot: wish.slot, grams, cents: wish.cents });
      }
    }
    // What was counted "nada" that evening is what the next day starts from.
    const found = oddShop === null ? null : stock[oddShop];
    if (oddShop !== null) stock[oddShop] = 0;
    return { product: p, demand, crates, moved, opens, taken, closes: stock, odd: found === null ? null : { shop: oddShop!, record: found } };
  }

  /** What each shop has of `p` when `day` begins: from the last evening it was counted, or from the start of its season. */
  function stockBefore(p: DemoProduct, day: string): number[] {
    const since: string[] = [];
    let stock = shops.map(() => 0);
    for (let past = lastOpen(day); inSeason(p, past); past = lastOpen(past)) {
      const counted = countOf(p, past);
      if (counted) {
        const lost = oddShopOf(p, past);
        stock = counted.map((grams, shop) => (shop === lost ? 0 : grams));
        break;
      }
      since.unshift(past);
    }
    for (const past of since) stock = live(p, past, stock).closes;
    return stock;
  }

  return { products: byName, isClosed, nextOpen, inSeason, live, stockBefore };
}
