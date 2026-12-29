import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SilentQuestion } from "@/components/pos/closing/cash/SilentQuestion";
import { hiddenShortItems } from "@/lib/day-close/hidden-short";
import { DrawerDay } from "@/components/admin/cash/DrawerDay";
import { CountList } from "@/components/admin/day-close/CountList";
import { ClosingInfoSchema, DayCountsSchema } from "@/lib/closing/types";
import { COUNT_COLUMNS, countDay } from "@/lib/public-demo/count-day";
import { oddCountItems, countList, type CountListView } from "@/lib/day-close/counts";
import { loadDayClose } from "@/lib/day-close/data";
import { loadEvenings } from "@/lib/day-close/evenings-data";
import { nightHead } from "@/lib/reports/night-format";
import { loadNight } from "@/lib/reports/night-data";
import { daySums } from "@/lib/day-close/words";
import { dayShopTable } from "@/lib/day-close/shop-table";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, ingest, invoicePayload, madridInstant, publish, recordSale, setNow, setOpeningDays, setTills, submitEntry, unload, value } from "../sql/helpers";
import { supabaseOver } from "../support/pglite-supabase";

/** "Recuento" in Cierre, on the real database: what was counted stands, the lines add up, and staff are told nothing. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/components/admin/day-close/actions", () => ({ voidCounts: vi.fn(), answerSilentTablet: vi.fn() }));

const START = "2026-12-01";
let db: PGlite;
let filler: string;
const at = (day: string, time: string) => madridInstant(db, day, time);
const clock = async (instant: string) => setNow(db, instant);

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await db.exec("update public.shops set name = 'Tienda ' || id");
  await clock(await at(addDays(START, -10), "08:00"));
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, addDays(START, -10));
  filler = await createProduct(db, { name: "Relleno" });
  for (let n = -9; n < 0; n += 1) await fill(addDays(START, n));
});
afterAll(() => db.close());

/** A ticket in each shop that sells on the tablet, so that its stock is known the next day. */
async function fill(day: string): Promise<void> {
  await clock(await at(day, "07:00"));
  for (const shop of [1, 2]) await recordSale(db, { shopId: shop, items: [{ product_id: filler, grams_sold: 1, price_per_kg: 1 }] });
}

/** Stock that was there before the day: in its opening. */
const stocked = async (shop: number, product: string, grams: number, instant: string) =>
  db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id, created_at) values ($1, $2, $3, 'unloading', gen_random_uuid(), $4)", [shop, product, grams, instant]);

/** A delivery of the day itself, the way one comes: left at the shop, then its price published. */
async function deliver(shop: number, name: string, crates: number, crate: number): Promise<void> {
  const { lines } = await ingest(db, invoicePayload({ lines: [{ name, crates, grams: crates * crate, cost: 1, price: 2 }] }));
  await unload(db, lines[0].invoice_line_id, shop, crates);
  await publish(db, [{ invoice_line_id: lines[0].invoice_line_id, final_retail_price_per_kg: 2 }]);
}

/** The owner's Cierre of a day, as the page builds it, looked at the next morning. */
async function cierre(day: string) {
  const client = supabaseOver(db);
  const now = new Date(await at(addDays(day, 1), "10:00"));
  await clock(now.toISOString());
  const view = await loadDayClose(client, day, { now });
  const evenings = (await loadEvenings(client, day))!;
  const nameOf = (id: string) => evenings.names.get(id) ?? id;
  return { view, evenings, list: countList(view, evenings.counts, nameOf), odd: oddCountItems(view, evenings.counts, (s) => s !== 3, nameOf) };
}
const lines = (list: CountListView | null) => (list ? [...list.top, ...list.rest] : []);
/** Per shop, what the list says in all: it must be the "Recuento" term. */
function listed(list: CountListView | null, shopName: string): number {
  return (
    lines(list)
      .filter((l) => l.shopName === shopName)
      .reduce((sum, l) => sum + (l.difference ?? 0), 0) + (list?.corrections.filter((c) => c.title.endsWith(shopName)).reduce((sum, c) => sum + c.grams, 0) ?? 0)
  );
}

function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)), chance: (p: number) => next() < p, pick: <T>(l: readonly T[]): T => l[Math.floor(next() * l.length)] };
}

interface Made {
  kind: "sale" | "waste" | "count" | "delivery";
  id: string;
  product: string;
  /** Minutes after the day's midnight: when it happened, and when it reached the server. */
  t: number;
  arrives: number;
  grams: number;
  tablet: string;
}

const EVENINGS = 25;

describe("random evenings (two tablets, late arrivals, corrections, undo)", () => {
  it("what was counted stands, the difference is right to the gram, and no staff reply holds the record or the difference", async () => {
    let counted = 0;
    let undone = 0;
    let lateSales = 0;
    for (let seed = 0; seed < EVENINGS; seed += 1) {
      const r = prng(seed + 1);
      const day = addDays(START, seed);
      await fill(day);
      const shop = 1;
      const products = [await createProduct(db, { name: `A${seed}`, crateWeightGrams: 10_000 }), await createProduct(db, { name: `B${seed}`, crateWeightGrams: 6_000 })];
      const midnight = Date.parse(await at(day, "00:00"));
      const iso = (minutes: number) => new Date(midnight + minutes * 60_000).toISOString();
      const made: Made[] = [];
      const times = new Set<number>();
      const when = (min: number, max: number) => {
        let t = r.int(min, max);
        while (times.has(t)) t += 1;
        times.add(t);
        return t;
      };
      const before = new Map<string, number>();
      await clock(iso(-600));
      for (const product of products) {
        before.set(product, r.int(20_000, 90_000));
        await stocked(shop, product, before.get(product)!, iso(-600));
      }
      for (let n = r.int(6, 14); n > 0; n -= 1) {
        const kind = r.pick(["sale", "sale", "waste", "count", "count", "delivery"] as const);
        const t = kind === "count" ? when(1_150, 1_330) : when(520, 1_350);
        const product = r.pick(products);
        // A third of what a tablet sends waits for the network, some of it until after the count.
        const arrives = kind !== "delivery" && r.chance(0.35) ? Math.min(t + r.int(1, 300), 1_430) : t;
        const crate = product === products[0] ? 10_000 : 6_000;
        const grams = kind === "delivery" ? crate * r.int(1, 3) : kind === "count" && r.chance(0.2) ? 0 : r.int(100, kind === "count" ? 60_000 : 9_000);
        made.push({ kind, id: randomUUID(), product, t, arrives, grams, tablet: r.pick(["a", "b"]) });
      }
      const replies: string[] = [];
      const gone = new Set<string>();
      const stored: Made[] = [];
      for (const m of [...made].sort((a, b) => a.arrives - b.arrives)) {
        await clock(iso(m.arrives));
        if (m.kind === "delivery") {
          const i = products.indexOf(m.product);
          await deliver(shop, `${"AB"[i]}${seed}`, m.grams / (i === 0 ? 10_000 : 6_000), i === 0 ? 10_000 : 6_000);
        }
        if (m.kind === "sale") await recordSale(db, { shopId: shop, saleId: m.id, soldAt: iso(m.t), deviceId: m.tablet, items: [{ product_id: m.product, grams_sold: m.grams, price_per_kg: 2 }] });
        // Its answer says what is left, as released: waste is not the count's reply.
        if (m.kind === "waste") await submitEntry(db, "waste", shop, day, { product_id: m.product, grams: m.grams, entry: "typed" }, { at: iso(m.t) });
        if (m.kind === "count") {
          const answer = await submitEntry(db, "counts", shop, day, { context: "closing", items: [{ id: m.id, product_id: m.product, counted_at: iso(m.t), grams: m.grams }] }, { at: iso(m.t) });
          expect(Object.keys(answer).sort(), "the answer to a count").toEqual(Object.keys(answer).filter((k) => !/differen|doubt|record|most/.test(k)).sort());
          replies.push(JSON.stringify(answer));
          counted += 1;
          stored.push(m);
          if (made.some((x) => x.kind === "sale" && x.product === m.product && x.t < m.t && x.arrives > m.arrives)) lateSales += 1;
        }
        // The owner takes back every answer of a product so far.
        if (m.kind === "count" && r.chance(0.15)) {
          const ids = stored.filter((x) => x.product === m.product && !gone.has(x.id)).map((x) => x.id);
          await value(db, "public.void_stock_counts($1::uuid[])", [ids]);
          ids.forEach((id) => gone.add(id));
          undone += ids.length;
        }
      }

      // What the tablets are told of the evening. Read before the owner looks, on the day itself.
      await clock(iso(1_435));
      const poll = await value<{ closing: unknown }>(db, "public.till_snapshot(1::smallint)");
      const closing = ClosingInfoSchema.parse(poll.closing);
      const staffSees = [JSON.stringify(poll.closing), ...replies].join("\n");

      const { view, evenings, list } = await cierre(day);
      const index = view.shops.findIndex((s) => s.id === shop);
      for (const product of products) {
        const mine = made.filter((m) => m.product === product && !gone.has(m.id)).sort((a, b) => a.t - b.t);
        let stock = before.get(product)!;
        let difference: number | null = null;
        for (const m of mine) {
          if (m.kind === "delivery") stock += m.grams;
          else if (m.kind !== "count") stock -= m.grams;
          else {
            const row = evenings.counts.find((c) => c.count_id === m.id)!;
            expect(row.difference, `seed ${seed}: difference of a count`).toBe(m.grams - stock);
            difference = (difference ?? 0) + (m.grams - stock);
            // The record and the difference are nowhere on a tablet. (A figure that is also a count or a sale says nothing.)
            const said = new Set(made.map((x) => x.grams));
            for (const secret of [stock, m.grams - stock]) if (Math.abs(secret) > 999 && !said.has(Math.abs(secret))) expect(staffSees, `seed ${seed}: ${secret}`).not.toMatch(new RegExp(`[:\\[,]-?${Math.abs(secret)}[,}\\]]`));
            stock = m.grams;
          }
        }
        // What was counted stands.
        expect(view.products.find((p) => p.id === product)!.shops[index].closing, `seed ${seed}: closing`).toBe(stock);
        const line = lines(list).find((l) => l.productId === product && l.shopName === "Tienda 1");
        if (difference !== null) expect(line?.difference, `seed ${seed}: the line`).toBe(difference);
        else expect(line?.difference ?? null).toBeNull();
        const last = mine.filter((m) => m.kind === "count").at(-1);
        if (last) expect(closing.days[1].counted.find((c) => c.product_id === product)?.grams, `seed ${seed}: the tablet's own answer`).toBe(last.grams);
      }
      expect(view.products.every((p) => p.shops[index].difference === 0), `seed ${seed}: nothing that does not add up`).toBe(true);
      expect(view.kilos.shops[index].closing, `seed ${seed}`).not.toBeNull();
      expect(listed(list, "Tienda 1"), `seed ${seed}: the list adds up to "Recuento"`).toBe(view.kilos.shops[index].other.count ?? 0);
      expect(list?.corrections ?? [], `seed ${seed}: all of it is the day's own counts`).toEqual([]);
    }
    expect({ counted: counted > 60, undone: undone > 5, lateSales: lateSales > 3 }).toEqual({ counted: true, undone: true, lateSales: true });
  }, 240_000);
});

describe("the owner's screen (2.4)", () => {
  const day = addDays(START, EVENINGS + 2);
  let tomato: string;
  let banana: string;
  let orange: string;
  let lettuce: string;

  beforeAll(async () => {
    [tomato, banana, orange, lettuce] = await Promise.all(["Tomate Daniela", "Plátano de Canarias", "Naranja", "Lechuga"].map((name, i) => createProduct(db, { name, crateWeightGrams: [6_000, 18_000, 15_000, 8_000][i] })));
    for (let n = EVENINGS; n < EVENINGS + 2; n += 1) await fill(addDays(START, n));
    await clock(await at(addDays(day, -1), "12:00"));
    const morning = await at(addDays(day, -1), "12:00");
    await stocked(2, tomato, 40_000, morning);
    await stocked(1, banana, 11_400, morning);
    await stocked(1, orange, 21_350, morning);
    await stocked(1, lettuce, 8_000, morning);
    await fill(day);
    await clock(await at(day, "20:45"));
    const count = (shop: number, product: string, grams: number, quarters: number, answers?: object) =>
      submitEntry(db, "counts", shop, day, { context: "closing", items: [{ id: randomUUID(), product_id: product, counted_at: new Date(Date.parse(evening)).toISOString(), grams, quarters, ...(answers ? { answers } : {}) }] });
    const evening = await at(day, "20:45");
    await count(2, tomato, 0, 0, { far_off: "yes" });
    await count(1, banana, 9_000, 2);
    await count(1, orange, 30_000, 8);
    await count(1, lettuce, 7_000, 3);
    await count(3, lettuce, 8_000, 4);
  });

  it("lists worst first, folds what is small or not known, and adds up shop by shop", async () => {
    const { view, list, odd } = await cierre(day);
    const row = (l: CountListView["top"][number]) => [l.product, l.shopName, l.record, l.counted, l.difference, l.mark?.text ?? null];
    expect(list!.top.map(row)).toEqual([
      ["Tomate Daniela", "Tienda 2", 40_000, 0, -40_000, "Confirmado en la tienda"],
      ["Naranja", "Tienda 1", 21_350, 30_000, 8_650, null],
    ]);
    // Up to a quarter crate is what counting by eye gives, and the scale shop's has nothing to compare with.
    expect(list!.rest.map((l) => [l.product, l.shopName, l.difference])).toEqual([
      ["Plátano de Canarias", "Tienda 1", -2_400],
      ["Lechuga", "Tienda 1", -1_000],
      ["Lechuga", "Tienda 3", null],
    ]);
    for (const [i, shop] of view.shops.entries()) if (view.kilos.shops[i].closing !== null && view.kilos.shops[i].opening !== null) expect(listed(list, shop.name), shop.name).toBe(view.kilos.shops[i].other.count ?? 0);
    expect(odd.map((o) => [o.title, o.reason])).toEqual([["Tomate Daniela, Tienda 2", "Han contado 0,000 kg y debía haber 40,000 kg. Confirmado en la tienda."]]);
    expect(list!.summary).toBe("Contados 3 productos en la Tienda 1, 1 en la 2 y 1 en la 3; de los demás habla el registro.");
  });

  it("puts «Recuento» last before the result, on the slate and in the table by shop, «s/d» for the scale shop", async () => {
    const { view } = await cierre(day);
    const [kilos] = daySums(view);
    expect(kilos.terms.map((t) => t.label).slice(-2)).toEqual(["Merma", "Recuento"]);
    const rows = dayShopTable(view)[0].rows;
    expect(rows.map((r) => r.label)).toEqual(["Había", "Entró", "Traspasos", "Vendido", "Merma", "Recuento", "Queda"]);
    expect(rows[5].cells[2]).toBe("s/d");
    expect(rows.every((r) => !r.label.startsWith("Otro"))).toBe(true);
  });

  it("names the odd one in the night message, without day_counts", async () => {
    const client = supabaseOver(db);
    const rpc = vi.spyOn(client, "rpc");
    const night = await loadNight(client, day, []);
    const text = nightHead(night, { locale: "es", style: "plain" }).join("\n");
    expect(text).toContain("Tienda 2, Tomate Daniela: han contado 0,000 kg y debía haber 40,000 kg.");
    // Confirmed in the shop: it is not said to be unconfirmed.
    expect(text).not.toContain("Sin confirmar");
    expect(text.match(/han contado/g)).toHaveLength(1);
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain("day_counts");
  });

  it("gives a correction the record there was before the evening, in the message and in Cierre", async () => {
    const product = await createProduct(db, { name: "Pera", crateWeightGrams: 10_000 });
    await stocked(2, product, 8_350, await at(addDays(day, -1), "12:00"));
    await clock(await at(day, "20:50"));
    for (const grams of [0, 150_000]) {
      await submitEntry(db, "counts", 2, day, { context: "closing", items: [{ id: randomUUID(), product_id: product, counted_at: await at(day, grams === 0 ? "20:48" : "20:49"), grams }] });
    }
    const sentence = "han contado 150,000 kg y debía haber 8,350 kg.";
    const night = await loadNight(supabaseOver(db), day, []);
    expect(nightHead(night, { locale: "es", style: "plain" }).join("\n")).toContain(`Tienda 2, Pera: ${sentence} Sin confirmar.`);
    const { odd, list } = await cierre(day);
    expect(odd.find((o) => o.title === "Pera, Tienda 2")!.reason.toLowerCase()).toBe(`${sentence} sin confirmar.`);
    expect(lines(list).find((l) => l.product === "Pera")).toMatchObject({ record: 8_350, difference: 141_650 });
  });

  it("writes the words of the list, never a name or euros", async () => {
    const { list } = await cierre(day);
    const html = renderToStaticMarkup(createElement(CountList, { view: list!, signInHref: "/login" }));
    for (const words of ["Recuento", "Registro, kg", "Contado, kg", "Diferencia, kg", "Ver los otros 3", "Primer recuento", "Contado a las 20:45, por cajas.", "Tienda 3: contado 8,000 kg a las 20:45.", "Anular"]) expect(html).toContain(words);
    expect(html).not.toMatch(/€|robo|falta|pérdida/i);
  });

  it("shows one record for a count with crates that have no price yet, everywhere the same, and names them", async () => {
    await clock(await at(day, "08:00"));
    const { lines: added } = await ingest(db, invoicePayload({ lines: [{ name: "Caqui blando", crates: 3, grams: 9_000, cost: 1, price: 2 }] }));
    const [line] = added;
    const product = (await db.query<{ product_id: string }>("select product_id from public.invoice_lines where id = $1", [line.invoice_line_id])).rows[0].product_id;
    await stocked(2, product, 8_350, await at(addDays(day, -1), "12:00"));
    await unload(db, line.invoice_line_id, 2, 3);
    await clock(await at(day, "20:50"));
    await submitEntry(db, "counts", 2, day, { context: "closing", items: [{ id: randomUUID(), product_id: product, counted_at: await at(day, "20:45"), grams: 500 }] });
    const sentence = "han contado 0,500 kg y debía haber 17,350 kg (con 3 cajas sin publicar).";
    const night = nightHead(await loadNight(supabaseOver(db), day, []), { locale: "es", style: "plain" }).join("\n").replaceAll("\u00a0", " ");
    expect(night).toContain(sentence);
    const check = async () => {
      const { view, list, odd } = await cierre(day);
      const mine = lines(list).find((l) => l.product === "Caqui blando")!;
      // The same record before and after the price: 8,35 kg and the three crates of 3 kg.
      expect(mine).toMatchObject({ record: 17_350, difference: -16_850 });
      // The list still adds up to the sum's "Recuento".
      const term = view.products.find((p) => p.id === product)!.shops[1].other.count ?? 0;
      expect((mine.difference ?? 0) + list!.corrections.filter((c) => c.title.startsWith("Caqui")).reduce((sum, c) => sum + c.grams, 0)).toBe(term);
      return { mine, odd: odd.find((o) => o.title === "Caqui blando, Tienda 2")!.reason.replaceAll("\u00a0", " "), corrections: list!.corrections.filter((c) => c.title.startsWith("Caqui")) };
    };
    const before = await check();
    expect(before.odd.toLowerCase()).toContain(sentence);
    expect(before.mine.unpriced).toBe("con 3 cajas sin publicar");
    expect(before.corrections.map((c) => [c.grams, c.reason])).toEqual([[9_000, "Cajas sin publicar: entran en el registro al ponerles precio."]]);
    await publish(db, [{ invoice_line_id: line.invoice_line_id, final_retail_price_per_kg: 2 }]);
    const after = await check();
    expect(after.mine.unpriced).toBeNull();
    // The delivery priced after the count is in "Entró" now: the line that keeps the sum adding up says so.
    expect(after.corrections.map((c) => [c.grams, c.reason])).toEqual([[9_000, "Ya estaba contado: lo apuntado después no lo suma dos veces."]]);
  });

  it("does not call a scale shop's count a correction: nobody knows what its record should hold", async () => {
    const product = await createProduct(db, { name: "Membrillo", crateWeightGrams: 10_000 });
    await stocked(3, product, 40_000, await at(addDays(day, -5), "12:00"));
    await clock(await at(day, "20:50"));
    await submitEntry(db, "counts", 3, day, { context: "closing", items: [{ id: randomUUID(), product_id: product, counted_at: await at(day, "20:45"), grams: 10_000 }] });
    const { view, list } = await cierre(day);
    expect(view.products.find((p) => p.id === product)!.stock[2].opening).toBe(false);
    expect(lines(list).find((l) => l.product === "Membrillo")).toMatchObject({ difference: null });
    expect(list!.corrections.filter((c) => c.title.startsWith("Membrillo"))).toEqual([]);
  });
});

describe("a wrong «No» about a silent tablet (decisions 85 and 88)", () => {
  const drawer = (answered: { since: string; count: number } | null, more: object = {}) =>
    renderToStaticMarkup(
      createElement(DrawerDay, {
        shopId: 1,
        cash: {
          status: "ok", day: "2026-12-28", missing: [], previous_day: null, opening_float: 100, takings: 50, takings_from: "till", card_total: 0, bizum_total: 0, cash_out: 0, cash_in: 0,
          expected: 150, counted: 150, difference: 0, float_left: 100, after_count: null, without_bizum: null, unsent_sales: 0, counted_at: "2026-12-28T20:00:00Z", count_id: randomUUID(), versions: 1, answered, movements: [], counts: [], ...more,
        },
      }),
    );

  it("offers «Cambiar la respuesta» only where something was answered", () => {
    expect(drawer({ since: "2026-12-28T13:10:00Z", count: 1 })).toContain("Cambiar la respuesta");
    expect(drawer(null)).not.toContain("Cambiar la respuesta");
  });

  it("says whose answer it is, and what the shop said after it, with its time (decision 93)", () => {
    const answered = { since: "2026-12-28T13:10:00Z", count: 1 };
    const his = drawer(answered, { others_used: false, others_at: "2026-12-28T21:00:00Z", owner_said: { used: false, at: "2026-12-28T21:00:00Z" }, shop_said: { used: true, at: "2026-12-28T21:10:00Z" } });
    expect(his).toContain("Tu respuesta: no se ha usado después, 22:00.");
    expect(his).toContain("La tienda dijo después que sí, 22:10.");
    const theirs = drawer(answered, { others_used: false, others_at: "2026-12-29T20:05:00Z", owner_said: null });
    expect(theirs).toContain("La tienda dijo que no, el martes 29, 21:05.");
    expect(theirs).not.toContain("Tu respuesta");
  });

  it("what the drawer once came to stays there, and once in «Por revisar» when the evening does not show it (decision 98)", () => {
    const row = (at: string, status: "short" | "ok" | "unknown", difference: number | null, more: object = {}) => ({ at, status, difference, missing: [], previous_day: null, preview: false, cause: "count", detail: {}, by_owner: false, ...more });
    const history = [row("2026-12-28T21:00:00Z", "short", -50), row("2026-12-28T21:10:00Z", "unknown", null, { missing: ["card"], cause: "correction", detail: { changed: ["card_total"] } })];
    const html = drawer(null, { history }).replace(/\u00a0/g, " ");
    expect(html).toContain("A las 22:00 faltaban 50,00 €.");
    expect(html).toContain("A las 22:10 se cambió la tarjeta: no se podía comprobar (falta la tarjeta).");
    expect(drawer(null)).not.toContain("Lo que ha ido saliendo");
    const shops = [{ name: "Tienda 1" }, { name: "Tienda 2" }, { name: "Tienda 3" }];
    const items = hiddenShortItems(shops, [null, { day: "2026-12-28", history }, { day: "2026-12-28", history: history.slice(0, 1) }]);
    expect(items).toMatchObject([{ kind: "hidden_short", title: "Tienda 2: antes faltaba dinero", amount: { cents: -5_000 }, shopIndex: 1 }]);
    // Smaller now is hidden too; as large, or larger, is not.
    const now = (difference: number) => hiddenShortItems(shops.slice(0, 1), [{ day: "2026-12-28", history: [...history, row("2026-12-28T21:20:00Z", "short", difference)] }]).length;
    expect([now(-20), now(-50), now(-60)]).toEqual([1, 0, 0]);
  });

  it("the shop's «Sí» he can still make his own; after his the shop has no key any more", () => {
    const silent = { since: "2026-12-28T13:10:00Z", count: 1 };
    const cash = { missing: ["silent_tablet" as const], silent, others_used: true };
    const keys = (props: object) => [...renderToStaticMarkup(createElement(SilentQuestion, { cash, day: "2026-12-28", onAnswer: () => undefined, ...props })).matchAll(/<button[^>]*>([^<]*)</g)].map((m) => m[1]);
    const owner = { onRetire: () => undefined };
    expect(keys({ ...owner, cash: { ...cash, asked: silent } })).toEqual(["No, después no", "Sí, se ha usado", "Esa tablet ya no se usa"]);
    expect(keys({ ...owner, cash: { ...cash, asked: null, owner_said: { used: true, at: "2026-12-28T21:00:00Z" } } })).toEqual(["No se ha usado", "Esa tablet ya no se usa"]);
    expect(keys({ cash: { ...cash, asked: silent } })).toEqual(["No se ha usado"]);
    expect(keys({ cash: { ...cash, asked: null } })).toEqual([]);
    expect(renderToStaticMarkup(createElement(SilentQuestion, { cash: { ...cash, asked: null }, day: "2026-12-28", onAnswer: () => undefined }))).toContain("Enciende la otra tablet para saber si cuadra.");
  });
});

describe("the public demo's counts", () => {
  it("leaves the record counted by eye, and one «nada» marked", async () => {
    const day = addDays(START, EVENINGS + 4);
    await clock(await at(day, "12:00"));
    const products = await Promise.all([1, 2, 3].map((n) => createProduct(db, { name: `Demo ${n}`, crateWeightGrams: 6_000 })));
    for (const product of products) await stocked(2, product, 40_000, await at(day, "12:00"));
    const made = countDay({ shop: 2, day, at: await at(day, "20:45"), products: products.map((id) => ({ id, crate: 6_000, record: 40_000 })), odd: products[0] });
    await clock(await at(day, "21:00"));
    for (const table of Object.keys(COUNT_COLUMNS) as (keyof typeof COUNT_COLUMNS)[]) {
      for (const row of made[table]) {
        const slots = row.map((_, i) => "$" + String(i + 1)).join(", ");
        await db.query("insert into public." + table + " (" + COUNT_COLUMNS[table] + ") values (" + slots + ")", row);
      }
    }
    const counts = DayCountsSchema.parse(await value(db, "public.day_counts($1::date, $1::date)", [day]));
    expect(counts.map((c) => [c.grams, c.doubtful])).toContainEqual([0, true]);
    for (const c of counts) expect(c.most).toBe(40_000);
    for (const c of counts.filter((c) => c.product_id !== products[0])) expect(Math.abs(c.grams! - 40_000)).toBeLessThanOrEqual(2_250);
  });
});
