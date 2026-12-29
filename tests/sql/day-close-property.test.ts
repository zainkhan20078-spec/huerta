import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { loadDayClose } from "@/lib/day-close/data";
import { loadNightlyInputs } from "@/lib/reports/nightly-data";
import { buildNightlyReport } from "@/lib/reports/nightly-report";
import { lineTotal, toCents } from "@/lib/money";
import { addDays, madridToday } from "@/lib/time";
import { insertMovement } from "../support/day-close-fixtures";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, ingest, invoicePayload, one, publish, recordSale, rows, unload, value } from "./helpers";

/**
 * Reconciliation property test. Random days of deliveries (published now, later or never),
 * sales (some synced late), waste, transfers and corrections (undone unloadings, replays,
 * compensating ledger rows) go through the real RPCs; a separate model in this file keeps
 * what each day must show. The day close must match it to the gram on every day, shop and
 * product, agree with the nightly report, and show a compensating row that has no record.
 */

const SHOPS = [1, 2, 3] as const;
const DAYS = 12;

/** Deterministic PRNG (mulberry32), so a failing seed can be replayed. */
function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
    shuffle: <T>(list: T[]): T[] => {
      for (let i = list.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    },
  };
}

interface Product {
  id: string;
  name: string;
  price: number;
  crateGrams: number;
}

interface Line {
  id: string;
  product: Product;
  crates: number;
  grams: number;
  published: boolean;
  unloaded: number;
  postedCrates: number;
  events: Array<{ id: string; shop: number; crates: number; day: number; postedDay: number | null }>;
}

interface Figures {
  received: number;
  transferIn: number;
  transferOut: number;
  sold: number;
  waste: number;
  /** Compensating 'unloading' rows: no record, so they must show as a difference. */
  unrecorded: number;
}

const zero = (): Figures => ({ received: 0, transferIn: 0, transferOut: 0, sold: 0, waste: 0, unrecorded: 0 });

class Model {
  readonly days = new Map<string, Figures>();
  readonly revenue = new Map<string, number>();
  readonly tickets = new Map<string, number>();
  at(day: number, shop: number, product: string): Figures {
    const key = `${day}:${shop}:${product}`;
    let f = this.days.get(key);
    if (!f) this.days.set(key, (f = zero()));
    return f;
  }
}

class Simulation {
  readonly model = new Model();
  readonly lines: Line[] = [];
  private readonly products: Product[] = [];
  private readonly random: ReturnType<typeof prng>;
  private day = 0;
  private clock = 0;
  private sales: Array<{ saleId: string; shop: number; items: Array<{ product_id: string; grams_sold: number; price_per_kg: number }>; soldAt: string }> = [];

  constructor(
    private readonly db: PGlite,
    seed: number,
    private readonly dates: string[],
  ) {
    this.random = prng(seed);
  }

  private get today() {
    return this.day === DAYS - 1;
  }

  /** Past days get a simulated time (the RPCs stamp now()); today keeps real time. */
  private now(): string {
    this.clock += this.random.int(1, 12);
    const minutes = 6 * 60 + this.clock;
    const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
    const mm = String(minutes % 60).padStart(2, "0");
    // Noon UTC decides the offset: none of the simulated days is a clock change.
    const offset = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", timeZoneName: "longOffset" })
      .formatToParts(new Date(`${this.dates[this.day]}T12:00:00Z`))
      .find((p) => p.type === "timeZoneName")?.value;
    return `${this.dates[this.day]}T${hh}:${mm}:00${offset?.replace("GMT", "") || "+00:00"}`;
  }

  private async lastLedgerId(): Promise<number> {
    return value<number>(this.db, "coalesce((select max(id) from public.inventory_ledger), 0)::int");
  }

  /** Rewrites the timestamps of what an operation just wrote (triggers off: test only). */
  private async stamp(run: (at: string) => Promise<void>): Promise<void> {
    if (this.today) return;
    await this.db.exec("set session_replication_role = replica");
    try {
      await run(this.now());
    } finally {
      await this.db.exec("set session_replication_role = origin");
    }
  }

  private post(line: Line, event: Line["events"][number]) {
    const before = Math.floor((line.postedCrates * line.grams) / line.crates);
    line.postedCrates += event.crates;
    const grams = Math.floor((line.postedCrates * line.grams) / line.crates) - before;
    this.model.at(this.day, event.shop, line.product.id).received += grams;
    event.postedDay = this.day;
  }

  async setUp() {
    for (let i = 0; i < 6; i += 1) {
      const name = `Producto ${i}`;
      const price = this.random.int(80, 900) / 100;
      const crateGrams = this.random.int(2, 12) * 1000;
      const id = await createProduct(this.db, { name, pricePerKg: price, crateWeightGrams: crateGrams });
      this.products.push({ id, name, price, crateGrams });
    }
  }

  async delivery() {
    const product = this.random.pick(this.products);
    const crates = this.random.int(1, 8);
    const grams = crates * this.random.int(1_500, 9_000) + this.random.int(0, crates - 1);
    const res = await ingest(this.db, invoicePayload({ lines: [{ name: product.name, crates, grams, cost: 1, price: product.price }] }));
    const line: Line = { id: res.lines[0].invoice_line_id, product, crates, grams, published: false, unloaded: 0, postedCrates: 0, events: [] };
    this.lines.push(line);
    for (const shop of this.random.shuffle([...SHOPS])) if (line.unloaded < crates) await this.unloadAt(line, shop);
    if (this.random.chance(0.6)) await this.publishLine(line);
  }

  private async unloadAt(line: Line, shop: number) {
    const crates = this.random.int(1, line.crates - line.unloaded);
    const before = await this.lastLedgerId();
    const res = await unload(this.db, line.id, shop, crates);
    const event = { id: res.unloading_event_id, shop, crates, day: this.day, postedDay: null as number | null };
    line.events.push(event);
    line.unloaded += crates;
    if (line.published) this.post(line, event);
    await this.stamp(async (at) => {
      await this.db.query("update public.unloading_events set created_at = $2, posted_to_ledger_at = case when posted_to_ledger_at is null then null else $2::timestamptz end where id = $1", [event.id, at]);
      await this.db.query("update public.inventory_ledger set created_at = $2 where id > $1", [before, at]);
    });
  }

  private async publishLine(line: Line) {
    const before = await this.lastLedgerId();
    await publish(this.db, [{ invoice_line_id: line.id, final_retail_price_per_kg: line.product.price }]);
    line.published = true;
    for (const event of line.events) if (event.postedDay === null) this.post(line, event);
    await this.stamp(async (at) => {
      await this.db.query("update public.unloading_events set posted_to_ledger_at = $2 where invoice_line_id = $1 and posted_to_ledger_at >= now() - interval '1 hour'", [line.id, at]);
      await this.db.query("update public.inventory_ledger set created_at = $2 where id > $1", [before, at]);
    });
  }

  async publishPending() {
    const drafts = this.lines.filter((l) => !l.published);
    if (drafts.length > 0) await this.publishLine(this.random.pick(drafts));
  }

  async unloadMore() {
    const open = this.lines.filter((l) => l.unloaded < l.crates);
    if (open.length > 0) await this.unloadAt(this.random.pick(open), this.random.pick(SHOPS));
  }

  /** "Corregir": an unposted unloading is deleted. */
  async undoUnloading() {
    const candidates = this.lines.flatMap((l) => l.events.filter((e) => e.postedDay === null).map((e) => ({ l, e })));
    if (candidates.length === 0) return;
    const { l, e } = this.random.pick(candidates);
    await this.db.query("select public.delete_unloading_event($1)", [e.id]);
    l.events.splice(l.events.indexOf(e), 1);
    l.unloaded -= e.crates;
  }

  async sale() {
    const shop = this.random.pick(SHOPS);
    const items = this.random.shuffle([...this.products]).slice(0, this.random.int(1, 4)).map((p) => ({
      product_id: p.id,
      grams_sold: this.random.int(1, 2_500),
      price_per_kg: this.random.chance(0.1) ? Math.max(0.01, toCents(p.price) - 30) / 100 : p.price,
    }));
    const saleId = randomUUID();
    const before = await this.lastLedgerId();
    const soldAt = this.today ? new Date().toISOString() : this.now();
    await recordSale(this.db, { shopId: shop, saleId, soldAt, items, payment: this.random.pick(["cash", "card", "bizum"]) });
    // Half of the tills were online (ledger written at the time of the sale), half synced now.
    if (!this.today && this.random.chance(0.5)) {
      await this.db.exec("set session_replication_role = replica");
      await this.db.query("update public.inventory_ledger set created_at = $2 where id > $1", [before, soldAt]);
      await this.db.query("update public.sales set received_at = $2 where id = $1", [saleId, soldAt]);
      await this.db.exec("set session_replication_role = origin");
    }
    this.sales.push({ saleId, shop, items, soldAt });
    for (const item of items) this.model.at(this.day, shop, item.product_id).sold += item.grams_sold;
    const key = `${this.day}:${shop}`;
    this.model.revenue.set(key, (this.model.revenue.get(key) ?? 0) + items.reduce((acc, i) => acc + toCents(lineTotal(i.grams_sold, i.price_per_kg)), 0));
    this.model.tickets.set(key, (this.model.tickets.get(key) ?? 0) + 1);
  }

  /** A till retries a sale that was already recorded: nothing may change. */
  async replaySale() {
    if (this.sales.length === 0) return;
    const s = this.random.pick(this.sales.slice(-5));
    const res = await recordSale(this.db, { shopId: s.shop, saleId: s.saleId, soldAt: s.soldAt, items: s.items });
    expect(res.duplicate).toBe(true);
  }

  async waste() {
    const shop = this.random.pick(SHOPS);
    const product = this.random.pick(this.products);
    const grams = this.random.int(1, 1_500);
    const eventId = randomUUID();
    const before = await this.lastLedgerId();
    await this.db.query("select public.record_spoilage($1, $2::smallint, $3, $4)", [eventId, shop, product.id, grams]);
    if (this.random.chance(0.2)) await this.db.query("select public.record_spoilage($1, $2::smallint, $3, $4)", [eventId, shop, product.id, grams]);
    // When it happened decides its day, not when it was posted.
    await this.stamp(async (at) => {
      await this.db.query("update public.inventory_ledger set created_at = $2, happened_at = $2 where id > $1", [before, at]);
    });
    this.model.at(this.day, shop, product.id).waste += grams;
  }

  async transfer() {
    const [from, to] = this.random.shuffle([...SHOPS]);
    const product = this.random.pick(this.products);
    const crates = this.random.int(1, 2);
    const requested = await value<{ transfer: { id: string; grams_amount: number }; duplicate: boolean }>(
      this.db,
      "public.request_stock_transfer($1::smallint, $2::smallint, $3, $4)",
      [from, to, product.id, crates],
    );
    if (requested.duplicate) return;
    const { id, grams_amount } = requested.transfer;
    const outcome = this.random.int(1, 10);
    if (outcome > 9) return; // stays pending
    const before = await this.lastLedgerId();
    await this.db.query(outcome > 7 ? "select public.reject_stock_transfer($1)" : "select public.approve_stock_transfer($1)", [id]);
    await this.stamp(async (at) => {
      await this.db.query("update public.stock_transfers set requested_at = $2, resolved_at = $2 where id = $1", [id, at]);
      await this.db.query("update public.inventory_ledger set created_at = $2, happened_at = $2 where id > $1", [before, at]);
    });
    if (outcome > 7) return;
    this.model.at(this.day, from, product.id).transferOut += grams_amount;
    this.model.at(this.day, to, product.id).transferIn += grams_amount;
  }

  /** A mistake fixed by hand: the ledger is append-only, so a compensating row. */
  async compensate() {
    const shop = this.random.pick(SHOPS);
    const product = this.random.pick(this.products);
    const grams = this.random.int(1, 400);
    const at = this.today ? new Date().toISOString() : this.now();
    if (this.random.chance(0.5)) {
      await insertMovement(this.db, { shop, product: product.id, grams, type: "unloading", at });
      this.model.at(this.day, shop, product.id).unrecorded += grams;
    } else {
      await insertMovement(this.db, { shop, product: product.id, grams: -grams, type: "spoilage", at });
      this.model.at(this.day, shop, product.id).waste += grams;
    }
  }

  async run() {
    await this.setUp();
    for (this.day = 0; this.day < DAYS; this.day += 1) {
      this.clock = 0;
      const operations: Array<() => Promise<void>> = [];
      const add = (n: number, op: () => Promise<void>) => {
        for (let i = 0; i < n; i += 1) operations.push(op);
      };
      add(this.random.int(1, 2), () => this.delivery());
      add(this.random.int(0, 2), () => this.publishPending());
      add(this.random.int(0, 1), () => this.unloadMore());
      add(this.random.int(0, 1), () => this.undoUnloading());
      add(this.random.int(3, 9), () => this.sale());
      add(this.random.int(0, 3), () => this.waste());
      add(this.random.int(0, 2), () => this.transfer());
      add(this.random.int(0, 1), () => this.replaySale());
      add(this.random.chance(0.35) ? 1 : 0, () => this.compensate());
      for (const op of this.random.shuffle(operations)) await op();
    }
  }

  get productList() {
    return this.products;
  }

  unpublishedAt(day: number, shop: number, product: string): number {
    return this.lines
      .filter((l) => l.product.id === product)
      .flatMap((l) => l.events)
      .filter((e) => e.shop === shop && e.day <= day && (e.postedDay === null || e.postedDay > day))
      .reduce((acc, e) => acc + e.crates, 0);
  }
}

describe.each([1, 20270101, 987654])("reconciliation over random days (seed %i)", (seed) => {
  it(`matches the model for ${DAYS} days, every shop and product, and the nightly report`, async () => {
    const db = await createTestDb();
    try {
      const today = madridToday();
      const dates = Array.from({ length: DAYS }, (_, i) => addDays(today, i - DAYS + 1));
      const sim = new Simulation(db, seed, dates);
      await sim.run();
      const client = supabaseOver(db);
      const stock = new Map<string, number>();
      let differences = 0;
      const holidays = new Set(
        (await rows<{ d: string }>(db, "select event_date::text as d from public.calendar_events where shops_closed")).map((r) => r.d),
      );

      for (const [day, date] of dates.entries()) {
        const view = await loadDayClose(client, date);
        let unrecordedRows = 0;
        for (const p of sim.productList) {
          const shown = view.products.find((x) => x.id === p.id);
          for (const [i, shop] of SHOPS.entries()) {
            const m = sim.model.at(day, shop, p.id);
            const key = `${shop}:${p.id}`;
            const opening = stock.get(key) ?? 0;
            const closing = opening + m.received + m.transferIn - m.transferOut - m.sold - m.waste + m.unrecorded;
            stock.set(key, closing);
            if (m.unrecorded !== 0) unrecordedRows += 1;
            const f = shown?.shops[i];
            const label = `seed ${seed}, ${date}, shop ${shop}, ${p.name}`;
            expect(
              {
                opening: f?.opening ?? 0,
                received: f?.received ?? 0,
                transferIn: f?.transferIn ?? 0,
                transferOut: f?.transferOut ?? 0,
                sold: f?.sold ?? 0,
                waste: f?.waste ?? 0,
                closing: f?.closing ?? 0,
                difference: f?.difference ?? 0,
                unpublished: shown?.unpublishedCrates[i] ?? sim.unpublishedAt(day, shop, p.id),
              },
              label,
            ).toEqual({
              opening,
              received: m.received,
              transferIn: m.transferIn,
              transferOut: m.transferOut,
              sold: m.sold,
              waste: m.waste,
              closing,
              difference: m.unrecorded,
              unpublished: sim.unpublishedAt(day, shop, p.id),
            });
          }
        }
        differences += unrecordedRows;
        // A shop without tickets has no verdict (closed on a holiday, else missing).
        const sold = SHOPS.map((shop) => (sim.model.tickets.get(`${day}:${shop}`) ?? 0) > 0);
        const checkable = SHOPS.map((_, i) => sold[i] || holidays.has(date));
        const unrecordedShops = SHOPS.map((shop, i) => checkable[i] && sim.productList.some((p) => sim.model.at(day, shop, p.id).unrecorded !== 0));
        const expectedVerdicts = SHOPS.map((_, i) => (unrecordedShops[i] ? "unbalanced" : checkable[i] ? "balanced" : "unchecked"));
        expect(view.shops.map((s) => s.verdict), date).toEqual(expectedVerdicts);
        expect(view.checks.rowsWithDifference, date).toBe(
          SHOPS.reduce((acc, shop, i) => acc + (checkable[i] ? sim.productList.filter((p) => sim.model.at(day, shop, p.id).unrecorded !== 0).length : 0), 0),
        );
        expect(view.checks.moneyGaps, date).toEqual([]);

        const report = buildNightlyReport(await loadNightlyInputs(client, date));
        for (const [i, shop] of SHOPS.entries()) {
          expect(view.summary.shops[i], date).toMatchObject({
            revenueCents: sim.model.revenue.get(`${day}:${shop}`) ?? 0,
            tickets: sim.model.tickets.get(`${day}:${shop}`) ?? 0,
            marginCents: toCents(report.shop_totals[i].gross_margin_eur),
          });
          expect(view.summary.shops[i].revenueCents).toBe(toCents(report.shop_totals[i].revenue));
        }
      }

      // The last closing stock is the live stock the till sees.
      const live = await rows<{ shop_id: number; product_id: string; grams: number }>(
        db,
        "select shop_id, product_id, remaining_grams::int as grams from public.v_shop_live_inventory",
      );
      for (const row of live) expect(row.grams, `${row.shop_id} ${row.product_id}`).toBe(stock.get(`${row.shop_id}:${row.product_id}`) ?? 0);

      // The run exercised what it claims to.
      const counts = await one<Record<string, number>>(
        db,
        `select count(*) filter (where movement_type = 'sale')::int as sales,
                count(*) filter (where movement_type = 'unloading')::int as received,
                count(*) filter (where movement_type = 'spoilage')::int as waste,
                count(*) filter (where movement_type = 'transfer_in')::int as transfers
           from public.inventory_ledger`,
      );
      expect(Math.min(counts.sales, counts.received, counts.waste, counts.transfers)).toBeGreaterThan(0);
      expect(differences).toBeGreaterThan(0);
    } finally {
      await db.close();
    }
  });
});
