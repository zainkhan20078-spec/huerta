import { describe, expect, it } from "vitest";
import { adviceFor, gapsOf, type AdviceInputs } from "@/lib/forecast/advice";
import { weeklyClosures } from "@/lib/closing-days";
import type { CalendarEventRow, ForecastProductRow } from "@/lib/forecast/advisor";
import { formatForecastMessage } from "@/lib/forecast/format";
import { buildPurchase } from "@/lib/purchase/build";
import { tillPartDays, type TillChange } from "@/lib/till-days";
import { addDays } from "@/lib/time";
import { GRAPE, sale, SHOPS } from "../support/purchase-view";

/**
 * The buying advice from what is known of each shop: the list for tomorrow read while today is
 * still selling, and shops whose sales or stock nobody wrote down. No shop is ever taken for one
 * that sold nothing, and no stock that nobody can know is taken off.
 */

/** A Wednesday and the Thursday after it: neither has a weekday factor. */
const TODAY = "2026-12-16";
const TOMORROW = "2026-12-17";
const LEEK = "22222222-2222-4222-8222-222222222222";

/** Crates of 5 kg, 9 on a normal day. */
const grapes = (over: Partial<ForecastProductRow> = {}): ForecastProductRow => ({
  product_id: GRAPE,
  product_name: "Uva Blanca",
  category_bracket: "Fruta",
  default_crate_weight_grams: 5_000,
  configured_baseline_crates: 9,
  historical_baseline_crates: null,
  ...over,
});

const event = (over: Partial<CalendarEventRow>): CalendarEventRow => ({ event_date: TODAY, event_name: "Nochebuena", demand_multiplier: 1, affected_categories: [], affected_product_ids: [], shops_closed: false, ...over });

/** What one shop did: `perDay` grams of grapes on each of the days before today it has tickets of. */
interface ShopStory {
  perDay?: number;
  /** Days before today without a ticket. */
  silent?: string[];
  soldToday?: number;
  stock?: number;
  /** Grams that came in, two days ago. 0: nothing is written down. */
  received?: number;
  tillOff?: boolean;
  switched?: Array<Omit<TillChange, "shop_id">>;
  weekdays?: number[];
  /** Days the owner said it did not open. */
  shut?: string[];
  restart?: string;
}

interface Moment {
  today?: string;
  time?: string;
  day?: string;
  events?: CalendarEventRow[];
  products?: ForecastProductRow[];
}

/** The reads of one moment, from what each shop did. Shops not told of have nothing and are closed every day. */
function reads(stories: ShopStory[], { today = TODAY, time = "11:00", day = addDays(today, 1), events = [], products = [grapes()] }: Moment = {}): AdviceInputs {
  const before = Array.from({ length: 14 }, (_, i) => addDays(today, i - 14));
  const told = SHOPS.map((shop, i) => ({ shop, story: stories[i] }));
  const holiday = (d: string) => events.some((e) => e.event_date === d && e.shops_closed);
  return {
    day,
    now: new Date(`${today}T${time}:00+01:00`),
    shops: SHOPS,
    products,
    calendar: events,
    history: {
      current: told.flatMap(({ shop, story }) => (story ? [{ shop_id: shop.id, product_id: GRAPE, grams: story.stock ?? 0 }] : [])),
      opening: [],
      days: told.flatMap(({ shop, story }) => {
        if (!story) return [];
        const rests = (d: string) => (story.weekdays ?? []).includes(new Date(`${d}T12:00:00Z`).getUTCDay());
        const sold = before.filter((d) => !holiday(d) && !rests(d) && !story.silent?.includes(d)).map((d) => sale(shop.id, GRAPE, d, story.perDay ?? 0));
        const came = { shop_id: shop.id, product_id: GRAPE, day: addDays(today, -2), net_grams: story.received ?? 100_000, sold_grams: 0 };
        return [...sold, came, sale(shop.id, GRAPE, today, story.soldToday ?? 0)];
      }),
      unpublished: [],
    },
    currency: {
      // As stock_currency(today) answers for shops whose opening days are set.
      shops: told.flatMap(({ shop, story }) => (story ? [{ shop_id: shop.id, gap_before: story.silent?.filter((d) => (!story.restart || d > story.restart) && !story.shut?.includes(d)).at(-1) ?? null, gap_on_day: (story.soldToday ?? 0) === 0, restarted: story.restart === today, restart_day: story.restart ?? null }] : [])),
      since: told.flatMap(({ shop, story }) => (story ? [{ shop_id: shop.id, product_id: GRAPE, day: story.restart ?? "2026-11-02" }] : [])),
    },
    closingDays: told.map(({ shop, story }) => ({ id: shop.id, name: shop.name, weekdays: story ? (story.weekdays ?? []) : [0, 1, 2, 3, 4, 5, 6] })),
    notOpened: told.flatMap(({ shop, story }) => (story?.shut ?? []).map((day) => ({ shop_id: shop.id, day }))),
    tillsOff: told.filter(({ story }) => story?.tillOff).map(({ shop }) => shop.id),
    partDays: told.flatMap(({ shop, story }) => [...tillPartDays((story?.switched ?? []).map((c) => ({ ...c, shop_id: shop.id })), shop.id)].map((day) => ({ shop_id: shop.id, day }))),
  };
}

const ask = (stories: ShopStory[], moment: Moment = {}) => {
  const advice = adviceFor(reads(stories, moment));
  const [p] = advice.result.products;
  return { advice, crates: p?.recommended_crates, stock: p?.current_stock_grams, grams: p?.recommended_grams, usual: p?.usual_part_grams, sold: p?.grams_sold_7d, days: p?.open_days_7d };
};
const message = (stories: ShopStory[], moment: Moment = {}, locale: "es" | "en" = "es") => {
  const advice = adviceFor(reads(stories, moment));
  return formatForecastMessage(advice.result, { locale, style: "plain", gaps: gapsOf(advice) });
};

const at = (day: string, time: string) => new Date(`${day}T${time}:00+01:00`).toISOString();
const daysBefore = (n: number, today = TODAY) => Array.from({ length: n }, (_, i) => addDays(today, i - n));

describe("the list for tomorrow, read while today is still selling", () => {
  /** One shop that sells 40 kg a day; `delivered` was on its shelves when it opened. */
  const list = ({ delivered, sold, closed = false, ...moment }: Moment & { delivered: number; sold: number; closed?: boolean }) =>
    ask([{ perDay: 40_000, soldToday: sold, stock: delivered - sold }], { time: closed ? "21:30" : "11:00", ...moment });

  it("is not empty in the early morning, when the whole delivery is still there", () => {
    // 60 kg delivered, 40 kg expected today: 20 kg at closing. Tomorrow needs 44 kg: 24 kg, 5 crates.
    expect(list({ delivered: 60_000, sold: 0 })).toMatchObject({ crates: 5, stock: 20_000 });
  });

  it("does not move while the day sells as expected: morning, midday, evening and closed give one list", () => {
    expect([0, 9_000, 21_500, 38_000, 40_000].map((sold) => list({ delivered: 60_000, sold }).crates)).toEqual([5, 5, 5, 5, 5]);
    expect(list({ delivered: 60_000, sold: 40_000, closed: true }).crates).toBe(5);
  });

  it("does not take half a day for a day of sales", () => {
    // 280 kg in the 7 days before today, whatever today has sold; closed, today is the last of the 7.
    for (const sold of [0, 10_000, 39_000]) expect(list({ delivered: 60_000, sold })).toMatchObject({ sold: 280_000, days: 7 });
    expect(list({ delivered: 60_000, sold: 33_000, closed: true })).toMatchObject({ sold: 273_000, days: 7 });
  });

  it("still counts on the expected sales on a slow day, and corrects itself at closing", () => {
    expect(list({ delivered: 60_000, sold: 10_000 }).crates).toBe(5);
    // 50 kg were left in the end: nothing to buy.
    expect(list({ delivered: 60_000, sold: 10_000, closed: true }).crates).toBe(0);
  });

  it("takes nothing more off once more was sold than expected", () => {
    // A very busy day: 52 kg sold of 40 expected, 8 kg left. 44 − 8 = 36 kg, 8 crates.
    for (const closed of [false, true]) expect(list({ delivered: 60_000, sold: 52_000, closed })).toMatchObject({ crates: 8, stock: 8_000 });
  });

  it("never goes below an empty shelf", () => {
    // 10 kg left and 40 still expected: tomorrow's whole 44 kg, 9 crates, not 74 kg.
    expect(list({ delivered: 10_000, sold: 0 })).toMatchObject({ crates: 9, stock: 0 });
  });

  it("expects a holiday eve to sell what the formula says of it", () => {
    const eve = { today: "2026-12-24", day: "2026-12-26", events: [event({ event_date: "2026-12-24", demand_multiplier: 1.4 }), event({ event_date: "2026-12-25", event_name: "Navidad", shops_closed: true })] };
    // 40 × 1.4 = 56 kg expected on the Thursday: 60 − 56 = 4 kg at closing. The Saturday sells 52 kg: 57.2 − 4, 11 crates.
    expect(list({ delivered: 60_000, sold: 0, ...eve })).toMatchObject({ crates: 11, stock: 4_000 });
  });

  it("uses today's own weekday, not tomorrow's", () => {
    // A Thursday (×1) before a Friday (×1.30): 40 kg expected today, 57.2 kg to have tomorrow.
    expect(list({ delivered: 60_000, sold: 0, today: "2026-12-17" })).toMatchObject({ stock: 20_000, crates: 8 });
  });

  it("expects nothing of a holiday, and buys nothing for one", () => {
    expect(list({ delivered: 60_000, sold: 0, events: [event({ event_name: "Navidad", shops_closed: true })] }).stock).toBe(60_000);
    expect(list({ delivered: 60_000, sold: 0, events: [event({ event_date: TOMORROW, shops_closed: true })] }).advice.result).toMatchObject({ closed: { event_name: "Nochebuena" }, products: [] });
  });

  it("is, once closed, the next morning's message to the last field", () => {
    const day = { perDay: 40_000, stock: 18_370 };
    const evening = adviceFor(reads([{ ...day, soldToday: 33_000 }, { perDay: 12_000, soldToday: 9_000, stock: 2_000 }], { time: "21:30" }));
    // The same tickets seen from 04:30, when today is yesterday.
    const reading = reads([{ ...day, soldToday: 33_000 }, { perDay: 12_000, soldToday: 9_000, stock: 2_000 }]);
    const morning = adviceFor({ ...reading, now: new Date(`${TOMORROW}T04:30:00+01:00`) });
    expect(evening.result).toEqual(morning.result);
    expect(gapsOf(evening)).toEqual(gapsOf(morning));
  });
});

describe("what is left at closing, shop by shop", () => {
  const shop = (perDay: number, stock: number, soldToday = 0, over: Partial<ShopStory> = {}): ShopStory => ({ perDay, stock, soldToday, ...over });
  const atClosing = (...stories: ShopStory[]) => ask(stories).stock;

  it("takes nothing off the others for what a shop that rests tomorrow still sells today", () => {
    const open = [shop(20_000, 30_000, 5_000), shop(10_000, 18_000, 2_000)];
    // 30 − 15 and 18 − 8. The third has 35 kg to sell this afternoon, and its shelves are not counted tomorrow, a Thursday.
    expect(atClosing(...open, shop(40_000, 35_000, 5_000, { weekdays: [4] }))).toBe(25_000);
    expect(atClosing(...open)).toBe(25_000);
  });

  it("does not serve one shop's customers with what another has over", () => {
    // 50 of 60 kg stay in the first; the second sells its 5 kg and has nothing for the other 35.
    expect(atClosing(shop(10_000, 60_000), shop(40_000, 5_000))).toBe(50_000);
  });

  it("never leaves a shop below nothing, nor takes more off for one that is below it already", () => {
    expect(atClosing(shop(40_000, 10_000), shop(40_000, -3_000), shop(10_000, 12_000))).toBe(2_000);
  });

  it("lets a shop that sold more than expected take nothing off, and give nothing to the rest", () => {
    // The first sold 30 of 20 kg; the second has 10 of its 25 to go.
    expect(atClosing(shop(20_000, 9_000, 30_000), shop(25_000, 40_000, 15_000))).toBe(39_000);
  });

  it("keeps the stock of a shop that rests today and opens tomorrow", () => {
    expect(atClosing(shop(20_000, 30_000, 0, { weekdays: [3] }), shop(20_000, 30_000))).toBe(40_000);
  });

  it("counts on a shop that sells on a day off to go on selling, as Hoy and Cierre do", () => {
    // 45 kg left at 11:00 and 15 of its 20 kg to go, whatever the settings, the owner or the calendar said of today.
    const sells = shop(20_000, 45_000, 5_000);
    expect(atClosing(sells)).toBe(30_000);
    expect(atClosing({ ...sells, shut: [TODAY] })).toBe(30_000);
    const rests = { ...sells, weekdays: [3] };
    expect(atClosing(rests)).toBe(30_000);
    // Nobody opens on Wednesdays: then the calendar closes the day as well.
    expect(ask([rests], { events: weeklyClosures(reads([rests]).closingDays, TODAY, TODAY) }).stock).toBe(30_000);
    expect(ask([sells], { events: [event({ event_name: "Navidad", shops_closed: true })] }).stock).toBe(30_000);
  });

  it("averages each shop over its own days", () => {
    // The second rests on Sundays: 120 kg in 6 days are 20 a day, 140 in 7 for the two shops' one sum.
    const rests = shop(20_000, 50_000, 0, { weekdays: [0] });
    expect(ask([rests])).toMatchObject({ stock: 30_000, sold: 120_000, days: 6 });
    expect(ask([shop(10_000, 0), rests])).toMatchObject({ sold: 210_000, days: 7 });
  });
});

describe("shops whose sales nobody wrote down", () => {
  const sells: ShopStory = { perDay: 10_000, soldToday: 4_000, stock: 6_000 };
  /** Its till has been off for months: deliveries come in and nothing goes out. */
  const off: ShopStory = { silent: daysBefore(14), stock: 700_000, tillOff: true };

  it("give the usual order as it is when no shop has any, and the message lists it", () => {
    const events = [event({ event_date: "2026-12-19", event_name: "Feria", demand_multiplier: 3 })];
    for (const time of ["04:30", "11:00", "21:45"]) {
      const { advice, crates, stock } = ask([off, off, off], { time, events });
      expect([crates, stock, advice.nothingKnown]).toEqual([9, 0, true]);
      expect(advice.result.products[0]).toMatchObject({ delta_crates: 0, alert: false, reasons: [], fiesta: null });
    }
    expect(message([off, off, off], { time: "04:30", day: TODAY, events })).toBe(
      ["Compras 16/12/2026 (miércoles)", "Faltan ventas por producto para calcular la compra: pide tu pedido habitual.", "Feria en 3 días: tu pedido habitual no lo cuenta.", "• 9 cajas de Uva Blanca"].join("\n\n"),
    );
    expect(message([off, off, off], { time: "04:30", day: TODAY }, "en")).toBe(
      ["Buying advice 16/12/2026 (Wednesday)", "Not enough sales per product to work out the order: order as usual.", "• 9 crates of Uva Blanca"].join("\n\n"),
    );
  });

  it("say there is nothing to go by without a usual order either", () => {
    expect(message([off, off, off], { products: [grapes({ configured_baseline_crates: null })] })).toBe(
      "Compras 17/12/2026 (jueves)\n\nFaltan ventas por producto y no hay pedido habitual: no se puede calcular la compra.",
    );
  });

  it("count with their part of the usual order, by what each received, and nothing of their stock", () => {
    // Shops 1 and 2: 20 kg a day, 22 to have, 0 left at closing. Shop 3 gets half of the usual 45 kg.
    const { advice, ...third } = ask([{ ...sells, received: 50_000 }, { ...sells, received: 50_000 }, { ...off, received: 100_000 }]);
    expect(third).toMatchObject({ stock: 0, usual: 22_500, grams: 44_500, crates: 9 });
    expect(advice.onUsual.map((s) => s.name)).toEqual(["Tienda 3"]);
    // A product it never gets is not bought for it.
    expect(ask([sells, sells, { ...off, received: 0 }], { products: [grapes()] }).usual).toBe(15_000);
  });

  it("share it equally when somebody's deliveries are not written down", () => {
    expect(ask([sells, { ...off, received: 0 }, { ...off, received: 400_000 }]).usual).toBe(30_000);
  });

  it("do not lower their part with what the other shops have over", () => {
    expect(ask([{ ...sells, stock: 500_000 }, { ...sells, stock: 500_000 }, off])).toMatchObject({ usual: 15_000, grams: 15_000, crates: 3 });
  });

  it("are named in the message, which no longer says that the usual order covers the demand", () => {
    const text = message([{ ...sells, stock: 4_000 }, { ...sells, stock: 4_000 }, off], { products: [grapes({ configured_baseline_crates: 8 })] });
    expect(text).toBe(
      "Compras 17/12/2026 (jueves)\n\nFaltan ventas por producto de la Tienda 3: va con su parte de tu pedido habitual, y su stock no se resta.\n\nSin cambios: pide tu pedido habitual.",
    );
    expect(message([sells, off, off], { products: [grapes({ configured_baseline_crates: 30 })] })).toContain("Faltan ventas por producto de las tiendas 2 y 3: van con su parte de tu pedido habitual, y su stock no se resta.");
  });

  it("are not said to be without sales in the reasons", () => {
    const [p] = ask([{ ...sells, perDay: 0, soldToday: 0 }, off]).advice.result.products;
    expect(p.reasons).toEqual([]);
  });

  it("do not matter on a day they rest", () => {
    const { advice } = ask([sells, sells, { ...off, weekdays: [4] }]);
    expect(advice.onUsual).toEqual([]);
    expect(gapsOf(advice)).toMatchObject({ onUsual: [], stockUnknown: [], stockOf: ["Tienda 1", "Tienda 2"] });
  });
});

describe("a till that was switched", () => {
  const known: ShopStory = { perDay: 10_000, soldToday: 10_000, stock: 5_000 };
  const YESTERDAY = addDays(TODAY, -1);

  it("off yesterday at noon: that day is no day to average, and its stock is no longer known", () => {
    const { advice, ...figures } = ask([known, known, { ...known, perDay: 10_000, soldToday: 0, stock: 300_000, tillOff: true, switched: [{ at: at(YESTERDAY, "12:00"), on: false }] }]);
    // 7 days of two shops and 6 of the third, all at 10 kg a day; only 10 kg are taken off.
    expect(figures).toMatchObject({ sold: 210_000, days: 7, stock: 10_000, usual: 0, grams: 23_000 });
    expect(gapsOf(advice)).toEqual({ onUsual: [], nothingKnown: false, stockUnknown: ["Tienda 3"], stockOf: ["Tienda 1", "Tienda 2"], fiestas: [] });
    expect(message([known, known, { ...known, soldToday: 0, tillOff: true, switched: [{ at: at(YESTERDAY, "12:00"), on: false }] }])).toContain("No se sabe el stock de la Tienda 3: no se resta, así que puede sobrar.");
  });

  it("off last night: its stock is known until the shop opens", () => {
    const shop: ShopStory = { ...known, soldToday: 0, stock: 40_000, tillOff: true, switched: [{ at: at(YESTERDAY, "22:00"), on: false }] };
    expect(ask([shop], { time: "04:30", day: TODAY })).toMatchObject({ stock: 40_000, crates: 0 });
    // For tomorrow, what it will sell today without a record is taken off as it is anywhere else.
    expect(ask([shop], { time: "04:30" })).toMatchObject({ stock: 30_000 });
    // From 06:00 its scale sells, and nobody knows.
    expect(ask([shop], { time: "06:00" })).toMatchObject({ stock: 0, crates: 3 });
  });

  it("off this morning and on again: what it sold meanwhile is not written down", () => {
    const switched = [{ at: at(TODAY, "09:00"), on: false }, { at: at(TODAY, "12:30"), on: true }];
    for (const time of ["13:00", "21:45"]) expect(ask([{ ...known, switched }], { time })).toMatchObject({ stock: 0 });
    // Closed, today is not one of the days averaged either.
    expect(ask([{ ...known, soldToday: 1_000, switched }], { time: "21:45" })).toMatchObject({ sold: 60_000, days: 6 });
    // Ten minutes are a switch that was tried.
    expect(ask([{ ...known, switched: [{ at: at(TODAY, "09:00"), on: false }, { at: at(TODAY, "09:10"), on: true }] }], { time: "13:00" })).toMatchObject({ stock: 5_000 });
  });

  it("halfway a month ago: every day since is whole, and the stock still is not known", () => {
    const month = "2026-11-18";
    expect(ask([{ ...known, switched: [{ at: at(month, "11:00"), on: false }, { at: at(month, "15:00"), on: true }] }])).toMatchObject({ sold: 70_000, days: 7, stock: 0 });
  });

  it("back on for days: its average counts from the fourth, its stock only after a restart", () => {
    const back = (days: number, over: Partial<ShopStory> = {}): ShopStory => ({ ...known, soldToday: 10_000, stock: 90_000, silent: daysBefore(14).slice(0, 14 - days), ...over });
    expect(ask([known, back(3)]).advice.onUsual.map((s) => s.name)).toEqual(["Tienda 2"]);
    const fourth = ask([known, back(4)]);
    expect(fourth.advice.onUsual).toEqual([]);
    expect(fourth).toMatchObject({ sold: 140_000, days: 7, stock: 5_000 });
    expect(ask([known, back(4, { restart: daysBefore(4)[0], stock: 9_000 })]).stock).toBe(14_000);
  });

  it("on at noon with the stock started afresh that same day: known from then on", () => {
    const restart = daysBefore(5)[0];
    const shop: ShopStory = { ...known, stock: 7_000, silent: daysBefore(14).slice(0, 9), restart, switched: [{ at: at(restart, "12:00"), on: true }] };
    expect(ask([shop])).toMatchObject({ stock: 7_000, sold: 40_000, days: 4 });
    // The same day, too.
    expect(ask([{ ...shop, silent: daysBefore(14), restart: TODAY, switched: [{ at: at(TODAY, "09:30"), on: true }] }, known]).advice.shops[0].stockOf(GRAPE)).toBe(7_000);
  });
});

it("does not miss the sales of a day the owner said a shop did not open", () => {
  // Four days shut: the other three are all it opened, so they are its average, and its stock is known.
  const shut = daysBefore(5).slice(0, 4);
  const story: ShopStory = { perDay: 10_000, soldToday: 10_000, stock: 5_000, silent: shut };
  expect(ask([story]).advice).toMatchObject({ nothingKnown: true });
  const marked = ask([{ ...story, shut }]);
  expect(marked).toMatchObject({ sold: 30_000, days: 3, stock: 5_000, crates: 2 });
  expect(marked.advice.shops[0]).toMatchObject({ openDays: 3, soldDays: 3 });
});

it("buys nothing for a shop that does not open that very day, and for none when nobody does", () => {
  const sells: ShopStory = { perDay: 10_000, stock: 0 };
  const today = { time: "05:30", day: TODAY };
  // 20 kg and a tenth more for two shops; 11 kg for the one that opens.
  expect(ask([sells, sells], today)).toMatchObject({ grams: 22_000, crates: 5 });
  const one = ask([sells, { ...sells, stock: 90_000, shut: [TODAY] }], today);
  expect(one).toMatchObject({ grams: 11_000, crates: 3 });
  expect(one.advice.counted.map((s) => s.name)).toEqual(["Tienda 1"]);
  // The mark is for its day: tomorrow it counts again.
  expect(ask([sells, { ...sells, shut: [TODAY] }], { time: "05:30" }).advice.counted).toHaveLength(2);
  // It opened after all: its tickets say so.
  expect(ask([sells, { ...sells, shut: [TODAY], soldToday: 2_000 }], { day: TODAY }).advice.counted).toHaveLength(2);
  // One rests on Wednesdays and the other does not open.
  const nobody: ShopStory[] = [{ ...sells, weekdays: [3] }, { ...sells, shut: [TODAY] }];
  expect(ask(nobody, today).advice.result).toMatchObject({ closed: { event_name: "No abrió" }, products: [] });
  expect(message(nobody, today)).toBe("Hoy cerrado (no abre ninguna tienda). No hay recomendaciones de compra.");
  expect(message(nobody, today, "en")).toBe("Closed today (no shop opens). No buying recommendations.");
});

describe("the advice against the tickets themselves", () => {
  /** Rounds up over whole numbers, as the formula does. */
  const ceil = (n: bigint, d: bigint) => (n <= BigInt(0) ? BigInt(0) : (n + d - BigInt(1)) / d);
  let seed = 20_261_228;
  const dice = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;

  it("gives what a hand count of 300 made-up weeks gives", () => {
    const seen = { usual: 0, unknownStock: 0, mixed: 0 };
    for (let round = 0; round < 300; round++) {
      const today = addDays("2027-01-11", dice(300));
      const time = ["04:30", "11:00", "18:30", "21:30"][dice(4)];
      const day = time === "04:30" || dice(3) === 0 ? today : addDays(today, 1);
      const closed = time === "21:30";
      const stories = [0, 1, 2].map((): ShopStory => {
        const kind = dice(5);
        return { perDay: 1 + dice(30_000), soldToday: dice(2) * dice(40_000), stock: dice(90_000) - 5_000, received: 1 + dice(200_000), ...(kind === 0 && { silent: daysBefore(14, today), tillOff: true }), ...(kind === 1 && { silent: daysBefore(14, today).slice(-1 - dice(5)) }) };
      });
      const got = ask(stories, { today, time, day });

      // By hand: each shop's tickets on the 7 days that are over, its stock if no day was silent, and the usual order for who has under 4 days.
      const week = daysBefore(7, closed && day > today ? addDays(today, 1) : today);
      const factor = (d: string) => BigInt([100, 85, 85, 100, 100, 130, 130][new Date(`${d}T12:00:00Z`).getUTCDay()]);
      const by = stories.map((s) => {
        const daily = week.map((d) => (d === today ? (s.soldToday ?? 0) : s.silent?.includes(d) ? 0 : s.perDay!)).filter((g) => g > 0);
        // With every opening day set, a day without tickets is a gap; today only once it is over.
        const stockKnown = !s.silent && !(closed && s.soldToday === 0) && !(s.tillOff && time !== "04:30");
        return { s, sum: daily.reduce((a, b) => a + b, 0), days: daily.length, stockKnown };
      });
      const averaged = by.filter((b) => b.days >= 4);
      const most = Math.max(1, ...averaged.map((b) => b.days));
      const sold = averaged.every((b) => b.days === most)
        ? averaged.reduce((a, b) => a + b.sum, 0)
        : Math.round(averaged.reduce((a, b) => a + (b.sum / b.days) * most, 0));
      const left = averaged.reduce((a, b) => {
        const has = b.stockKnown ? Math.max(0, b.s.stock!) : 0;
        const expected = Number((BigInt(b.sum) * factor(today) * BigInt(2) + BigInt(b.days * 100)) / BigInt(b.days * 200));
        return a + has - (day > today && !closed ? Math.min(has, Math.max(0, expected - (b.s.soldToday ?? 0))) : 0);
      }, 0);
      const worked = ceil(BigInt(sold) * factor(day) * BigInt(110) - BigInt(left) * BigInt(most * 10_000), BigInt(most * 10_000));
      const rest = by.filter((b) => b.days < 4);
      const received = (some: typeof by) => some.reduce((a, b) => a + b.s.received!, 0);
      const usual = rest.length === 0 ? 0 : rest.length === 3 ? 45_000 : Math.round((45_000 * received(rest)) / received(by));
      expect([round, got.sold, got.stock, got.usual, got.crates]).toEqual([round, sold, left, usual, Number(ceil(worked + BigInt(usual), BigInt(5_000)))]);
      if (rest.length > 0) seen.usual++;
      if (averaged.some((b) => !b.stockKnown)) seen.unknownStock++;
      if (averaged.some((b) => b.days !== most)) seen.mixed++;
    }
    // Every kind of week came up often.
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(20);
  });
});

it("leaves a product alone that no shop sold or has", () => {
  const advice = adviceFor(reads([{ perDay: 10_000 }], { products: [grapes(), grapes({ product_id: LEEK, product_name: "Puerro", configured_baseline_crates: null })] }));
  expect(advice.result).toMatchObject({ skipped: 1 });
});

/** LMO.md: two things the average and the usual order cannot see are said on the row, or he buys too little. */
describe("what a row says beside its figure", () => {
  const sells: ShopStory = { perDay: 20_000, soldToday: 20_000, stock: 2_000 };
  const off: ShopStory = { tillOff: true, soldToday: 0, switched: [{ at: "2026-11-02T09:00:00+01:00", on: false }] };
  const NEW_YEAR = event({ event_date: addDays(TOMORROW, 2), event_name: "Nochevieja – uvas", demand_multiplier: 3.5, affected_product_ids: [GRAPE] });
  const doubt = (stories: ShopStory[], moment: Moment = {}) => buildPurchase(reads(stories, moment)).rows.find((r) => r.id === GRAPE)!.doubt;

  it("says that the usual order knows nothing of a fiesta ahead, where a part of the row rests on it", () => {
    expect(doubt([sells, sells, off], { events: [NEW_YEAR] })).toBe("Uvas de Nochevieja el sábado: el pedido habitual no la cuenta");
    // All of it worked out from sales: the fiesta is in the figure.
    expect(doubt([sells, sells, sells], { events: [NEW_YEAR] })).toBeNull();
    // A fiesta that lowers it can only make him buy too much, and one past the window is not counted anywhere.
    expect(doubt([sells, sells, off], { events: [{ ...NEW_YEAR, demand_multiplier: 0.8 }] })).toBeNull();
    expect(doubt([sells, sells, off], { events: [{ ...NEW_YEAR, event_date: addDays(TOMORROW, 6) }] })).toBeNull();
    // Nobody has sales: that is said once, at the top.
    expect(doubt([off, off, off], { events: [NEW_YEAR] })).toBeNull();
  });

  it("says it once on the category where the fiesta is a whole category's", () => {
    const fruit = event({ event_date: addDays(TOMORROW, 2), event_name: "Nochevieja", demand_multiplier: 1.3, affected_categories: ["Fruta"] });
    const view = buildPurchase(reads([sells, sells, off], { events: [fruit] }));
    expect(view.categoryFiestas[0].effect).toMatch(/^\+30\s% \(el pedido habitual no la cuenta\)$/);
    expect(view.rows.find((r) => r.id === GRAPE)!.doubt).toBeNull();
    expect(buildPurchase(reads([sells, sells, sells], { events: [fruit] })).categoryFiestas[0].effect).toMatch(/^\+30\s%$/);
  });

  it("says that a product is new on sale, whose average is taken over days before it was there", () => {
    const inputs = reads([sells, sells, sells]);
    const first = addDays(TODAY, -4);
    const days = inputs.history.days.filter((d) => d.day >= first);
    const before = SHOPS.map((s) => sale(s.id, LEEK, addDays(TODAY, -6), 3_000));
    const rows = (history: AdviceInputs["history"]["days"], opening: AdviceInputs["history"]["opening"] = []) =>
      buildPurchase({ ...inputs, history: { ...inputs.history, days: history, opening } }).rows.find((r) => r.id === GRAPE)!.doubt;
    expect(rows([...days, ...before])).toBe("En venta desde el sábado: la media aún es baja");
    // It was on the shelf when the history begins: it is not new, however little it sold.
    expect(rows([...days, ...before], [{ shop_id: 1, product_id: GRAPE, grams: 4_000 }])).not.toMatch(/En venta/);
    // Counted on an earlier day: it was there.
    expect(rows([...days, ...before, { shop_id: 1, product_id: GRAPE, day: addDays(TODAY, -8), net_grams: 4_000, sold_grams: 0, count_grams: 4_000 }]) ?? "").not.toMatch(/En venta/);
    // A new installation: no shop sold anything before it, so no day dilutes the average.
    expect(rows(days) ?? "").not.toMatch(/En venta/);
    // Sold all week.
    expect(rows([...inputs.history.days, ...before]) ?? "").not.toMatch(/En venta/);
  });
});
