import { readFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { z } from "zod";
import { IvaRateSchema, SHOP_IDS } from "../contracts";
import type { DemoDb } from "../demo/db";
import { handleRest, type RestRequest } from "../demo/postgrest";
import { isOn, type FeatureOverride } from "../features/resolve";
import { log } from "../log";
import { addDays } from "../time";
import { earlierDrawers, emptyEvenings, EVENING_COLUMNS, EVENING_TABLES, eveningDueAt, eveningRows, forgottenNight, standingWords, type EveningRows, type EveningTable } from "./evenings";
import { imageFor } from "./images";
import { PACKAGED_COLUMNS, packagedGoodsRows } from "./packaged-goods";
import { OPENING } from "./product-day";
import { copyText, currentTradingDay, emptyRows, invoiceNumberOn, isClosed, madridTime, TRADE_COLUMNS, TRADE_TABLES, tradeUpTo, type DemoShopData, type TradeSlot, type TradeTable } from "./trade";
import { costOf, VISITOR_RPCS, VisitorCodec, type Change, type VisitorRpc } from "./visitor";

/**
 * The public demo's database: Postgres in this process (PGlite), in memory only.
 *
 * It holds the invented shop up to this minute (./trade.ts), the same for everybody. A visitor's
 * changes are applied inside a transaction that is never committed: it stays open while the same
 * visitor keeps asking and is rolled back for the next one. So nothing a visitor does is stored
 * here, reaches another visitor or piles up.
 *
 * All visitors of a server share this one database and its one thread. So requests wait in a queue
 * in which internet addresses take turns: whoever asks for much mostly waits for themselves. And
 * nothing a visitor sends can make the server drop the database: only a failure of the database
 * itself replaces it.
 */

interface Visitor {
  /** The visitor's cookie text: the same text means the same shop. "" = no changes. */
  key: string;
  changes: readonly Change[];
  /** What it takes to apply them. */
  cost: number;
}

export interface DemoAnswer {
  response: Response;
  /** The visitor's new cookie text, when the request changed something. */
  cookie: string | null;
}

/** A request that waits for its turn. */
interface Job {
  /** The visitor whose copy of the shop it needs. */
  key: string;
  /** The internet address it comes from; "" where no host reports one (a developer's computer). */
  from: string;
  /** When it came. */
  came: number;
  /** Of one address, the request that is due first goes first: the oldest, but those with much to apply let others pass. */
  due: number;
  /** Never rejects. */
  run: () => Promise<void>;
  refuse: () => void;
}

/**
 * The rows a visitor's change numbers (ledger, change history) follow this one: the same on every
 * instance, far above the shop's own, and higher for every later change.
 */
const rowNumber = (at: number): number => at * 1_000;
/** What the till reads. */
const STOCK_SNAPSHOTS: ReadonlySet<string | undefined> = new Set(["till_snapshot", "inventory_snapshot"]);
/** No visitor's key: the open copy is not (or no longer) exactly what one visitor should see. */
const OUTDATED = "outdated";
/**
 * No more than this many wait. One more, and the newest of the address with most requests waiting
 * hears at once that the demo is busy. (Not a time: that would turn visitors away from a slow server.)
 */
const MAX_WAITING = 300;
/** How long one address is served in a row while others wait. */
const TURN_MS = 150;
/** How long a visitor lets others at the same address go first, for each unit of cost. */
const YIELD_MS = 10;
/** Postgres keeps some 8 KB for each request until the transaction ends: after this many, a visitor's is started afresh. */
const MAX_IN_A_TRANSACTION = 1_000;
/** The web server gets the thread at least this often. */
const BREATHE_MS = 20;
/** What visitors' undone changes leave in the tables and in the log is cleared away each time the log has grown by this. */
const CLEAR_AFTER_BYTES = 16 * 1024 * 1024;
/** A database that failed is replaced, but not more often than this. */
const REPLACE_AFTER_MS = 10_000;

const CatalogueSchema = z.object({
  shops: z.array(z.object({ id: z.number(), name: z.string() })),
  suppliers: z.record(z.string(), z.string()),
  events: z.array(z.object({ date: z.string(), multiplier: z.number(), categories: z.array(z.string()), productIds: z.array(z.string()), closed: z.boolean() })),
});
const ProductsSchema = z.array(
  z.object({ id: z.string(), name: z.string(), category: z.string(), priceCents: z.number(), crateGrams: z.number(), cost: z.number(), dailyGrams: z.number(), basketGrams: z.number(), isPromo: z.boolean(), months: z.array(z.number()).nullable(), iva: IvaRateSchema }),
);

/**
 * While a shop is built, its server still answers whoever needs no shop: the PIN, the PIN screen. The
 * database does its work on the only thread, so at the end of a step of the build, once STEP_MS have
 * gone by, the thread is left alone for GIVE_WAY_MS, and for as long again while somebody is using it,
 * at most MAX_WAY_MS.
 */
const STEP_MS = 40;
const GIVE_WAY_MS = 10;
const MAX_WAY_MS = 500;
/** Rows copied in one step of a build: some 50 ms. */
const ROWS_AT_ONCE = 1_500;

let gaveWayAt = 0;
async function giveWay(): Promise<void> {
  if (performance.now() - gaveWayAt < STEP_MS) return;
  const until = performance.now() + MAX_WAY_MS;
  let busy = true;
  while (busy && performance.now() < until) {
    const before = performance.eventLoopUtilization();
    await sleep(GIVE_WAY_MS);
    busy = performance.eventLoopUtilization(before).utilization > 0.5;
  }
  gaveWayAt = performance.now();
}

/** Nobody is waiting on an open shop's next customers: they are loaded in one go. */
const goOn = (): Promise<void> => Promise.resolve();

/** Counts by weight and by the unit go into one table, which numbers them as they come (stock_counts.seq). */
const COUNTS = ["stock_counts", "unit_counts"] as const;
const countDayOf = (table: (typeof COUNTS)[number]) => {
  const column = TRADE_COLUMNS[table].split(", ").indexOf("closing_day");
  return (row: readonly unknown[]) => String(row[column]);
};

/** Opening days of trade before the current one: "Qué queda" has a count of each, and "Compra" needs two a week apart. */
export const HISTORY_OPENING_DAYS = 10;

/** `count` opening days before `day`. */
function openingDayBefore(events: DemoShopData["events"], day: string, count: number): string {
  let past = day;
  for (let left = count; left > 0; past = addDays(past, -1)) if (!isClosed(events, addDays(past, -1))) left -= 1;
  return past;
}

/** How long each step of opening a shop took, for the log: where a slow first visit goes. */
function stopwatch(): ((step: string) => void) & { steps: Record<string, number> } {
  let last = performance.now();
  const steps: Record<string, number> = {};
  return Object.assign(
    (step: string) => {
      const now = performance.now();
      steps[step] = Math.round(now - last);
      last = now;
    },
    { steps },
  );
}

export class DemoShop {
  /** Of its opening, in ms (stopwatch()). */
  steps: Record<string, number> = {};
  private mounted: string | null = null;
  /** Requests served in the transaction that is open. */
  private served = 0;
  private failed = false;
  private readonly openedAt = performance.now();
  /** The end of the database's log when it was last cleared. */
  private clearedAt = "0/0";
  private readonly waiting: Job[] = [];
  private working = false;
  /** When each address was last served, while requests wait. Kept nowhere else. */
  private readonly lastServed = new Map<string, number>();
  private breathedAt = 0;
  private keep = false;
  private nextTrade: IteratorResult<TradeSlot, void>;
  /** Days of trade whose evening is not written yet: the app still calls them today. */
  private readonly evenings: NonNullable<TradeSlot["closing"]>[] = [];
  /** The night Tienda 3's total was not typed. */
  private readonly forgotten: string;
  private lastVisitor: Visitor = { key: "", changes: [], cost: 0 };
  private readonly db: DemoDb;

  private constructor(
    private readonly pg: PGlite,
    /** The trading day this shop shows as the current one. */
    readonly day: string,
    private readonly events: DemoShopData["events"],
    private readonly trade: Iterator<TradeSlot, void>,
    private readonly codec: VisitorCodec,
    /** Every table numbered by a sequence (ledger, change history): "public.x_id_seq", … */
    private readonly sequences: readonly string[],
    private readonly now: () => number,
  ) {
    this.nextTrade = trade.next();
    this.forgotten = forgottenNight(events, day);
    this.db = {
      dataDir: "",
      query: async <T>(sql: string, params: readonly unknown[] = []) => (await pg.query<T>(sql, [...params])).rows,
      transaction: (fn) => this.savepoint(fn),
      close: () => pg.close(),
    };
  }

  /**
   * The shop brought up to this minute, from a folder the build made: the catalogue, or with
   * `opening` the image of today's trading day, which has everything before that day already (image()).
   */
  static async open(folder: Uint8Array<ArrayBuffer>, secret: string, now: () => number = Date.now, history?: number, opening = false): Promise<DemoShop> {
    const startedAt = performance.now();
    const pg = await DemoShop.database(folder);
    const start = Math.round(performance.now() - startedAt);
    try {
      const shop = await DemoShop.stock(pg, secret, now, history, opening ? "opening" : "all");
      shop.steps = { start, ...shop.steps };
      return shop;
    } catch (err) {
      await pg.close().catch(() => undefined);
      throw err;
    }
  }

  /**
   * The database as open() has it on the trading day `day` before anything of that day itself: the same
   * code, stopped there. The build stores one for each of the coming days (scripts/lib/demo-images.mjs).
   */
  static async image(catalogue: Uint8Array<ArrayBuffer>, day: string): Promise<Uint8Array<ArrayBuffer>> {
    const at = madridTime(day, OPENING[0][0]);
    const pg = await DemoShop.database(catalogue);
    try {
      // The database's own clock too: what it stamps by itself is dated that morning, not the day of the build.
      await pg.query("select set_config('demo.now', $1, false)", [new Date(at).toISOString()]);
      await DemoShop.stock(pg, "image", () => at, undefined, "image");
      await pg.exec("reset demo.now; reset session_replication_role");
      // Small and with nothing to recover: a database that starts from a log would skip numbers of its sequences.
      await pg.exec("vacuum full");
      await pg.exec("analyze");
      await pg.exec("checkpoint");
      return new Uint8Array(await (await pg.dumpDataDir("none")).arrayBuffer());
    } finally {
      await pg.close();
    }
  }

  /** The holidays around `now`, and the next `count` trading days from the current one: those the build makes images of. */
  static async tradingDays(catalogue: Uint8Array<ArrayBuffer>, now: number, count: number): Promise<{ closed: string[]; days: string[] }> {
    const pg = await DemoShop.database(catalogue);
    try {
      const { rows } = await pg.query<{ date: string }>(
        "select event_date::text as date from public.v_calendar_events where shops_closed and event_date between $1::date - 60 and $1::date + $2::int * 2 order by event_date",
        [new Date(now).toISOString().slice(0, 10), count],
      );
      const events = rows.map(({ date }) => ({ date, multiplier: 1, categories: [], productIds: [], closed: true }));
      const days = [currentTradingDay(events, now)];
      for (let day = addDays(days[0], 1); days.length < count; day = addDays(day, 1)) if (!isClosed(events, day)) days.push(day);
      return { closed: rows.map((row) => row.date), days };
    } finally {
      await pg.close();
    }
  }

  private static async database(folder: Uint8Array<ArrayBuffer>): Promise<PGlite> {
    const { PGlite } = await import("@electric-sql/pglite");
    return PGlite.create({ loadDataDir: new Blob([folder]) });
  }

  /**
   * Brings a database the build made up to this minute. "all": from the catalogue. "image": from the
   * catalogue up to the morning of the trading day. "opening": from such an image.
   */
  private static async stock(pg: PGlite, secret: string, now: () => number, days: number | undefined, part: "all" | "image" | "opening"): Promise<DemoShop> {
    const lap = stopwatch();
    // Its log is cleared away (see unmount), not kept for reuse.
    await pg.exec("set time zone 'UTC'; set wal_recycle = off; set wal_init_zero = off");
    // Wider than what is used: which day is current depends on the holidays.
    const around = new Date(now() - 50 * 86_400_000).toISOString().slice(0, 10);
    const { shops, suppliers, events: known } = CatalogueSchema.parse(
      (
        await pg.query(
          `select (select json_agg(json_build_object('id', id, 'name', name) order by id) from public.shops where is_active) as shops,
                  (select json_object_agg(name, id) from public.suppliers) as suppliers,
                  (select coalesce(json_agg(json_build_object('date', event_date, 'multiplier', demand_multiplier, 'categories', affected_categories,
                                                              'productIds', affected_product_ids, 'closed', shops_closed)), '[]')
                     from public.v_calendar_events where event_date between $1::date and $1::date + 75) as events`,
          [around],
        )
      ).rows[0],
    );
    await giveWay();
    const day = currentTradingDay(known, now());
    // All that follows goes by the trading day, never by the date on the clock: so an image made for a day is that day's shop.
    const from = addDays(day, -40);
    const events = known.filter((event) => event.date >= from && event.date <= addDays(from, 60));
    const morning = `${day}T07:00:00Z`;
    if (part !== "opening") {
    // The season, and the delivery that waits to be unloaded, belong to the current day.
    await pg.exec("set session_replication_role = replica");
    await pg.query("update public.products p set is_active = d.months is null or $1 = any (d.months) from demo.products d where d.product_id = p.id", [Number(day.slice(5, 7))]);
    // The kiwi crate that was left over is nine days old.
    const left = addDays(day, -9);
    const leftAt = `${left}T07:00:00Z`;
    await pg.query("update public.invoices set invoice_date = $1::date, created_at = $2, updated_at = $2, invoice_number = $3 where id in (select invoice_id from public.invoice_lines where status = 'published' and crates_left > 0)", [left, leftAt, `${left.slice(0, 4)}/${invoiceNumberOn(left)}`]);
    await pg.query("update public.invoice_lines set created_at = $1, updated_at = $1, published_at = $1 where status = 'published' and crates_left > 0", [leftAt]);
    // The prices were written when the shop was built: they are older than the history it shows.
    await pg.query("update public.product_prices set valid_from = $1", [`${from}T07:00:00Z`]);
    await pg.query("update public.invoices set invoice_date = $1::date, created_at = $2, updated_at = $2, invoice_number = $3 where status = 'draft'", [day, morning, `${day.slice(0, 4)}/${invoiceNumberOn(day)}`]);
    await pg.query("update public.invoice_lines set created_at = $1, updated_at = $1 where status = 'draft'", [morning]);
    await pg.query("update public.unloading_events set created_at = $1 where posted_to_ledger_at is null", [morning]);
    await giveWay();
    // The packaged goods: drinks, tins, jars and eggs, sold by the unit (./packaged-goods.ts). Their prices are as old as the others.
    const packaged = packagedGoodsRows(`${from}T07:00:00Z`, new Date(madridTime(day, 8 * 60 + 30)).toISOString());
    for (const [table, columns] of Object.entries(PACKAGED_COLUMNS) as [keyof typeof PACKAGED_COLUMNS, string][]) {
      for (const row of packaged[table]) await pg.query(`insert into public.${table} (${columns}) values (${row.map((_, i) => `$${i + 1}`).join(", ")})`, row);
    }
    await pg.exec("set session_replication_role = origin");
    await giveWay();
    }
    lap("catalogue");
    const products = ProductsSchema.parse(
      (
        await pg.query(
          `select p.id, p.name, p.category_bracket as category, (p.current_retail_price_per_kg * 100)::int as "priceCents", p.default_crate_weight_grams as "crateGrams",
                  d.cost::float8 as cost, d.daily_grams as "dailyGrams", d.basket_grams as "basketGrams", p.is_promo as "isPromo", d.months, d.iva
             from public.products p join demo.products d on d.product_id = p.id order by p.name`,
        )
      ).rows,
    );
    const catalogue = (await pg.query<{ id: string }>("select id from public.products where sold_by = 'weight' order by name")).rows.map((p) => p.id);
    const sequences = (await pg.query<{ name: string }>("select schemaname || '.' || sequencename as name from pg_sequences where schemaname = 'public'")).rows.map((s) => s.name);
    const history = days ?? Math.round((Date.parse(day) - Date.parse(openingDayBefore(events, day, HISTORY_OPENING_DAYS))) / 86_400_000);
    const trade = tradeUpTo({ shops, products, events, suppliers }, day, history);
    let marketDay = addDays(day, 1);
    while (isClosed(events, marketDay)) marketDay = addDays(marketDay, 1);
    const shop = new DemoShop(pg, day, events, trade, new VisitorCodec(secret, catalogue), sequences, now);
    await giveWay();
    lap("queries");
    const midnight = madridTime(day, 0);
    if (part === "opening") {
      shop.passOver(midnight);
    } else {
      await shop.load(earlierDrawers(events, shops, day, addDays(day, -history)), giveWay);
      await shop.load(standingWords(products, { first: addDays(day, -history), current: day, confirmed: openingDayBefore(events, day, 2), marketDay }), giveWay);
    }
    lap("words");
    await shop.catchUp(giveWay, part === "image" ? midnight : undefined);
    lap("trade");
    // What the last evenings came to, written as the shop would have: loaded without its triggers. Day by
    // day, oldest first: the same rows in the same order as all at once. An image has the days before.
    for (let past = part === "opening" ? day : addDays(day, -3); past <= day; past = addDays(past, 1)) {
      await pg.query("select private.begin_drawer_histories($1::date, $1::date)", [past]);
      await giveWay();
    }
    lap("drawers");
    if (part !== "opening") {
      for (const table of ["sales", "sale_items", "inventory_ledger", "invoice_lines"]) {
        await pg.exec(`analyze public.${table}`);
        await giveWay();
      }
      lap("analyze");
    }
    shop.steps = lap.steps;
    return shop;
  }

  /** The image already holds the trade before `until`: it is made again only to know what stands after it. */
  private passOver(until: number): void {
    while (!this.nextTrade.done && this.nextTrade.value.at < until) this.nextTrade = this.trade.next();
  }

  /** Time for a new one: the shops have opened on a later day, or the database has failed. */
  get isOver(): boolean {
    return currentTradingDay(this.events, this.now()) !== this.day || (this.failed && performance.now() - this.openedAt > REPLACE_AFTER_MS);
  }

  /** Closes the database, which gives its memory back, once every request it has is answered. */
  async close(): Promise<void> {
    // At least once: some requests are on their way to request() at this moment.
    do await sleep(50);
    while (this.working);
    await this.pg.close().catch(() => undefined);
  }

  /** One request to the REST API, answered for the visitor whose browser at the address `from` sent `cookie`. */
  request(req: RestRequest, cookie: string, from: string): Promise<DemoAnswer> {
    const visitor = this.visitorOf(cookie);
    const came = performance.now();
    return new Promise((resolve, reject) => {
      this.waiting.push({
        key: visitor.key,
        from,
        came,
        due: came + visitor.cost * YIELD_MS,
        run: () => this.serve(req, visitor).then(resolve, reject),
        refuse: () => resolve({ response: Response.json({ code: "DEMO_BUSY", message: "DEMO_BUSY" }, { status: 503 }), cookie: null }),
      });
      if (this.waiting.length > MAX_WAITING) this.refuseOne();
      if (!this.working) void this.work();
    });
  }

  private async serve(req: RestRequest, visitor: Visitor): Promise<DemoAnswer> {
    const name = req.segments[0] === "rpc" ? req.segments[1] : undefined;
    const rpc = VISITOR_RPCS.find((visitorRpc) => visitorRpc === name);
    // Before the try: a request that cannot be read says nothing about the database.
    const args = rpc ? z.record(z.string(), z.unknown()).parse(JSON.parse(await req.readBody())) : {};
    try {
      await this.catchUp();
      await this.mount(visitor);
      if (rpc) return await this.change(rpc, args, visitor);
      const response = await handleRest(this.db, req);
      if (response.status >= 500) this.distrust();
      return { response: STOCK_SNAPSHOTS.has(name) ? await this.upToNow(response, visitor) : response, cookie: null };
    } catch (err) {
      this.distrust();
      throw err;
    }
  }

  /** The database itself has failed: nobody gets the copy that is open, and soon there is a new database. */
  private distrust(): void {
    this.mounted = OUTDATED;
    this.failed = true;
  }

  /** The moment of the visitor's next change: after the last one, whatever this server's clock says. */
  private nextMoment(visitor: Visitor): number {
    return Math.max(this.now(), (visitor.changes.at(-1)?.at ?? 0) + 1);
  }

  /**
   * The till keeps subtracting its own waste until a snapshot covers that row (max_ledger_id). Here
   * the row can also be gone: lost to another tab, forgotten, or with "Empezar de nuevo". So a
   * snapshot covers every number up to now, whether or not there is a row.
   */
  private async upToNow(response: Response, visitor: Visitor): Promise<Response> {
    if (!response.ok) return response;
    const snapshot = z.looseObject({ max_ledger_id: z.number() }).parse(await response.json());
    return Response.json({ ...snapshot, max_ledger_id: rowNumber(this.nextMoment(visitor)) });
  }

  private visitorOf(cookie: string): Visitor {
    if (cookie === this.lastVisitor.key) return this.lastVisitor;
    const changes = this.codec.decode(cookie);
    if (changes.length === 0) return { key: "", changes, cost: 0 };
    this.lastVisitor = { key: cookie, changes, cost: costOf(changes) };
    return this.lastVisitor;
  }

  private async change(rpc: VisitorRpc, args: Record<string, unknown>, visitor: Visitor): Promise<DemoAnswer> {
    const change: Change = { rpc, at: this.nextMoment(visitor), args };
    const next = this.codec.fit([...visitor.changes, change]);
    if (next === null) return { response: Response.json({ code: "DEMO_FULL", message: "DEMO_FULL" }, { status: 400 }), cookie: null };
    this.mounted = OUTDATED; // as in mount(): nobody's until it is complete
    const response = await this.apply(change);
    if (response.status >= 500) this.distrust();
    const result: unknown = response.ok && response.status !== 204 ? await response.clone().json() : null;
    const repeated = typeof result === "object" && result !== null && (Reflect.get(result, "duplicate") === true || Reflect.get(result, "already_resolved") === true);
    if (!response.ok || repeated) {
      // A refused change was undone and a repeated one changed nothing: the list stays as it is.
      if (response.status < 500) this.mounted = visitor.key;
      return { response, cookie: null };
    }
    if (next.changes.length === visitor.changes.length + 1) this.mounted = next.text;
    return { response, cookie: next.text };
  }

  /**
   * Runs one change so that it writes the same rows every time (supabase/demo/clock.sql). The
   * settings belong to the visitor's transaction: whatever fails, they end with it.
   */
  private async apply(change: Change): Promise<Response> {
    await this.pg.query(
      `select set_config('demo.now', $1, true), set_config('demo.seed', $2, true), set_config('demo.n', '0', true),
              (select count(setval(name::regclass, $3::text::bigint)) from unnest($4::text[]) as s (name))`,
      [new Date(change.at).toISOString(), String(change.at), String(rowNumber(change.at)), [...this.sequences]],
    );
    this.keep = true;
    try {
      const body = JSON.stringify(change.args);
      const url = new URL(`http://demo.invalid/rest/v1/rpc/${change.rpc}`);
      const response = await handleRest(this.db, { method: "POST", segments: ["rpc", change.rpc], url, headers: new Headers(), readBody: () => Promise.resolve(body), role: "service_role" });
      // What the shop does at the end of a transaction: this one stays open.
      await this.pg.exec("set constraints all immediate; set constraints all deferred");
      return response;
    } finally {
      this.keep = false;
      await this.pg.exec("select set_config('demo.now', '', true), set_config('demo.seed', '', true)");
    }
  }

  /** Opens the visitor's own version of the shop, unless it is the one already open. */
  private async mount(visitor: Visitor): Promise<void> {
    if (this.mounted === visitor.key && ++this.served < MAX_IN_A_TRANSACTION) return;
    await this.unmount();
    this.served = 0;
    // Nobody's until every change is in: if one breaks, the next visitor must not get the rest.
    this.mounted = OUTDATED;
    await this.pg.exec("begin");
    for (const [i, change] of visitor.changes.entries()) {
      const response = await this.apply(change);
      // Yesterday's change may no longer fit today's shop: the rest still counts.
      if (!response.ok) log.info("public_demo.change_skipped", { rpc: change.rpc, status: response.status });
      if (change.rpc === "set_feature_settings") await this.sendCustomersAway(change.at, visitor.changes.slice(i + 1).find((later) => later.rpc === "set_feature_settings")?.at);
      await this.breathe();
    }
    this.mounted = visitor.key;
  }

  /**
   * Where the visitor has switched the till off, the invented customers leave no tickets from
   * `since` until the switches change again. The visitor's own later sales are not in yet.
   */
  private async sendCustomersAway(since: number, until?: number): Promise<void> {
    const { rows } = await this.pg.query<FeatureOverride>("select key, shop_id, enabled, baseline from public.feature_settings where key = 'till'");
    const off = SHOP_IDS.filter((shop) => !isOn(rows, "till", shop));
    if (off.length === 0) return;
    await this.pg.exec("set local session_replication_role = replica");
    await this.pg.query(
      `with tickets as (delete from public.sales where shop_id = any ($1::smallint[]) and created_at > $2 and created_at <= $3 returning id),
            items as (delete from public.sale_items i using tickets t where i.sale_id = t.id returning i.id)
       delete from public.inventory_ledger l using items i where l.reference_id = i.id and l.movement_type = 'sale'`,
      [off, new Date(since).toISOString(), until === undefined ? "infinity" : new Date(until).toISOString()],
    );
    await this.pg.exec("set local session_replication_role = origin");
    await this.pg.query("select private.rebuild_stock_levels($1::smallint[])", [off]);
  }

  private async unmount(): Promise<void> {
    if (this.mounted === null) return;
    await this.pg.exec("rollback");
    this.mounted = null;
    const { rows } = await this.pg.query<{ log: string; grown: number }>(
      "select pg_current_wal_insert_lsn()::text as log, pg_wal_lsn_diff(pg_current_wal_insert_lsn(), $1::pg_lsn)::float8 as grown",
      [this.clearedAt],
    );
    if (rows[0].grown < CLEAR_AFTER_BYTES) return;
    await this.pg.exec("vacuum");
    await this.pg.exec("checkpoint");
    this.clearedAt = rows[0].log;
  }

  /** handleRest's transaction. Only a visitor's change is kept; anything else is undone at once. */
  private async savepoint<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    await this.pg.exec("savepoint request");
    let undo = !this.keep;
    try {
      const tx = {
        query: (sql: string, params?: unknown[]) => this.pg.query(sql, params),
        rollback: () => {
          undo = true;
          return Promise.resolve();
        },
      };
      return await fn(tx as unknown as Transaction);
    } catch (err) {
      undo = true;
      throw err;
    } finally {
      if (undo) await this.pg.exec("rollback to savepoint request");
      await this.pg.exec("release savepoint request");
    }
  }

  /** Loads the invented trade up to this minute. Does nothing until the next customers are due. */
  private async catchUp(pause = goOn, before = Infinity): Promise<void> {
    const now = this.now();
    const eveningDue = () => this.evenings.length > 0 && eveningDueAt(this.evenings[0].day) <= now;
    const tradeDue = () => !this.nextTrade.done && this.nextTrade.value.at <= now && this.nextTrade.value.at < before;
    if (!tradeDue() && !eveningDue()) return;
    await this.unmount();
    const rows = emptyRows();
    for (; !this.nextTrade.done && tradeDue(); this.nextTrade = this.trade.next()) {
      for (const table of Object.keys(rows) as TradeTable[]) rows[table].push(...this.nextTrade.value.rows[table]);
      if (this.nextTrade.value.closing) this.evenings.push(this.nextTrade.value.closing);
      await pause();
    }
    const evenings = emptyEvenings();
    while (eveningDue()) {
      const { day, takings, counts, products } = this.evenings.shift()!;
      const made = eveningRows(day, takings, this.forgotten, products);
      rows.stock_counts.push(...counts.stock_counts);
      rows.inventory_ledger.push(...counts.inventory_ledger);
      rows.unit_counts.push(...counts.unit_counts);
      rows.unit_ledger.push(...counts.unit_ledger);
      for (const table of Object.keys(evenings) as EveningTable[]) evenings[table].push(...made[table]);
      await pause();
    }
    await this.pg.exec("begin; set local session_replication_role = replica");
    for (const [table, columns] of Object.entries(TRADE_COLUMNS) as [TradeTable, string][]) {
      if (!COUNTS.some((count) => count === table)) await this.copy(TRADE_TABLES[table] ?? table, columns, rows[table], pause);
    }
    // Day by day, so that the counts have the same numbers however many days are loaded at once: with an
    // image or without one, by a server that has just started or by one that has been open for a week.
    const days = new Set(COUNTS.flatMap((table) => rows[table].map(countDayOf(table))));
    for (const day of [...days].sort()) {
      for (const table of COUNTS) {
        const of = countDayOf(table);
        await this.copy(TRADE_TABLES[table] ?? table, TRADE_COLUMNS[table], rows[table].filter((row) => of(row) === day), pause);
      }
    }
    await this.copyEvenings(evenings, pause);
    // Without its trigger the ledger did not add up the stock of each product (public.stock_levels).
    await this.pg.exec("select private.rebuild_stock_levels(); commit");
  }

  private async load(evenings: EveningRows, pause = goOn): Promise<void> {
    await this.pg.exec("begin; set local session_replication_role = replica");
    await this.copyEvenings(evenings, pause);
    await this.pg.exec("commit");
  }

  private async copyEvenings(rows: EveningRows, pause: () => Promise<void>): Promise<void> {
    for (const [table, columns] of Object.entries(EVENING_COLUMNS) as [EveningTable, string][]) {
      await this.copy(EVENING_TABLES[table] ?? table, columns, rows[table], pause);
    }
  }

  /** In the transaction that is open, ROWS_AT_ONCE at a time, with a pause after each. */
  private async copy(table: string, columns: string, rows: Parameters<typeof copyText>[0], pause: () => Promise<void>): Promise<void> {
    for (let from = 0; from < rows.length; from += ROWS_AT_ONCE) {
      await this.pg.query(`copy public.${table} (${columns}) from '/dev/blob'`, [], { blob: new Blob([copyText(rows.slice(from, from + ROWS_AT_ONCE))]) });
      await pause();
    }
  }

  private refuseOne(): void {
    const count = new Map<string, number>();
    for (const { from } of this.waiting) count.set(from, (count.get(from) ?? 0) + 1);
    const most = Math.max(...count.values());
    this.waiting.splice(this.waiting.findLastIndex(({ from }) => count.get(from) === most), 1)[0].refuse();
  }

  /** One request at a time. Whoever has the turn goes on until it ends, with the copy of the shop that is open. */
  private async work(): Promise<void> {
    this.working = true;
    let turn = { from: "", ends: 0 };
    for (;;) {
      const goesOn = performance.now() < turn.ends ? this.next((job) => job.from === turn.from && job.key === this.mounted) : undefined;
      const job = goesOn ?? this.next(() => true);
      if (!job) break;
      await job.run();
      if (!goesOn) turn = { from: job.from, ends: performance.now() + TURN_MS };
      await this.breathe();
    }
    this.lastServed.clear();
    this.working = false;
  }

  /** Takes a request out of the queue: of the address that was not served for longest, the one that is due first. */
  private next(eligible: (job: Job) => boolean): Job | undefined {
    // An address not served yet counts from when it came: else whoever changes theirs all the time always goes first.
    const servedAt = (job: Job) => this.lastServed.get(job.from) ?? job.came;
    let next: Job | undefined;
    for (const job of this.waiting) {
      if (eligible(job) && (!next || (servedAt(job) - servedAt(next) || job.due - next.due) < 0)) next = job;
    }
    if (!next) return undefined;
    this.waiting.splice(this.waiting.indexOf(next), 1);
    this.lastServed.set(next.from, performance.now());
    return next;
  }

  /** The database has the web server's only thread: lets it take and answer other requests. */
  private async breathe(): Promise<void> {
    if (performance.now() - this.breathedAt < BREATHE_MS) return;
    await new Promise((resolve) => setImmediate(resolve));
    this.breathedAt = performance.now();
  }
}

/** Files made by scripts/build-public-demo.mjs and packed into every server function (next.config.ts). */
const built = (file: string) => readFileSync(path.join(process.cwd(), ".public-demo", file));

let prepared: Record<string, unknown[]> | undefined;

/** The rows behind the launcher and the PIN screen, by "table?columns", as the build found them. */
export function preparedRows(query: string): unknown[] | undefined {
  prepared ??= z.record(z.string(), z.array(z.unknown())).parse(JSON.parse(built("first-screens.json").toString("utf8")));
  return prepared[query];
}

// One database per process, however many times the bundler loads this module.
const STORE = Symbol.for("huerta.public-demo.shop");
type Store = { [STORE]?: { opening: Promise<DemoShop>; open: boolean } };

export const isShopOpen = (): boolean => (globalThis as Store)[STORE]?.open ?? false;

function openShop(secret: string): NonNullable<Store[typeof STORE]> {
  const startedAt = performance.now();
  let image = false;
  const open = async (): Promise<DemoShop> => {
    const catalogue = gunzipSync(built("shop.tar.gz"));
    const ready = imageFor(Date.now(), catalogue);
    if (ready) {
      try {
        const shop = await DemoShop.open(ready.data, secret, Date.now, undefined, true);
        image = true;
        return shop;
      } catch (err) {
        log.warn("public_demo.image_failed", { day: ready.day }, err);
      }
    }
    return DemoShop.open(catalogue, secret);
  };
  const entry = { opening: open(), open: false };
  entry.opening.then(
    (shop) => {
      entry.open = true;
      log.info("public_demo.shop_opened", { ms: Math.round(performance.now() - startedAt), day: shop.day, image, ...shop.steps });
    },
    () => undefined, // whoever waits for it hears it
  );
  return entry;
}

/** The shop of this server instance: opened by the first request, and again every trading day or after a failure. */
export async function demoShop(secret: string): Promise<DemoShop> {
  const store = globalThis as Store;
  const current = (store[STORE] ??= openShop(secret));
  let shop: DemoShop;
  try {
    shop = await current.opening;
  } catch (err) {
    if (store[STORE] === current) delete store[STORE];
    throw err;
  }
  if (!shop.isOver) return shop;
  if (store[STORE] === current) {
    store[STORE] = openShop(secret);
    void shop.close();
  }
  return demoShop(secret);
}
