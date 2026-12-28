import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { z } from "zod";
import type { DemoDb } from "../demo/db";
import { handleRest, type RestRequest } from "../demo/postgrest";
import { log } from "../log";
import { copyText, currentTradingDay, emptyRows, HISTORY_DAYS, TRADE_COLUMNS, tradeUpTo, type DemoShopData, type TradeSlot, type TradeTable } from "./trade";
import { VISITOR_RPCS, VisitorCodec, type Change, type VisitorRpc } from "./visitor";

/**
 * The public demo's database: Postgres in this process (PGlite), in memory only.
 *
 * It holds the invented shop up to this minute (./trade.ts), the same for everybody. A visitor's
 * changes are applied inside a transaction that is never committed: it stays open while the same
 * visitor keeps asking and is rolled back for the next one. So nothing a visitor does is stored
 * here, reaches another visitor or piles up.
 */

interface Visitor {
  /** The visitor's cookie text: the same text means the same shop. "" = no changes. */
  key: string;
  changes: readonly Change[];
}

export interface DemoAnswer {
  response: Response;
  /** The visitor's new cookie text, when the request changed something. */
  cookie: string | null;
}

interface Job {
  key: string;
  run: () => Promise<void>;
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
/** Rolled-back rows stay in the tables until a VACUUM. */
const VACUUM_AFTER_CHANGES = 1_000;
/** One visitor is served at most this many times in a row while others wait. */
const MAX_IN_A_ROW = 20;

const CatalogueSchema = z.object({
  shops: z.array(z.object({ id: z.number(), name: z.string() })),
  supplier_id: z.string(),
  events: z.array(z.object({ date: z.string(), multiplier: z.number(), categories: z.array(z.string()), productIds: z.array(z.string()), closed: z.boolean() })),
});
const ProductsSchema = z.array(
  z.object({ id: z.string(), name: z.string(), category: z.string(), priceCents: z.number(), crateGrams: z.number(), cost: z.number(), dailyGrams: z.number(), basketGrams: z.number(), isPromo: z.boolean() }),
);

export class DemoShop {
  private mounted: string | null = null;
  private rolledBack = 0;
  private busy = false;
  private readonly waiting: Job[] = [];
  private keep = false;
  private next: IteratorResult<TradeSlot, void>;
  private lastVisitor: Visitor = { key: "", changes: [] };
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
    this.next = trade.next();
    this.db = {
      dataDir: "",
      query: async <T>(sql: string, params: readonly unknown[] = []) => (await pg.query<T>(sql, [...params])).rows,
      transaction: (fn) => this.savepoint(fn),
      close: () => pg.close(),
    };
  }

  static async open(folder: Uint8Array<ArrayBuffer>, secret: string, now: () => number = Date.now, history = HISTORY_DAYS): Promise<DemoShop> {
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = await PGlite.create({ loadDataDir: new Blob([folder]) });
    await pg.exec("set time zone 'UTC'");
    const from = new Date(now() - 40 * 86_400_000).toISOString().slice(0, 10);
    const { shops, supplier_id, events } = CatalogueSchema.parse(
      (
        await pg.query(
          `select (select json_agg(json_build_object('id', id, 'name', name) order by id) from public.shops where is_active) as shops,
                  (select id from public.suppliers order by name limit 1) as supplier_id,
                  (select coalesce(json_agg(json_build_object('date', event_date, 'multiplier', demand_multiplier, 'categories', affected_categories,
                                                              'productIds', affected_product_ids, 'closed', shops_closed)), '[]')
                     from public.v_calendar_events where event_date between $1::date and $1::date + 60) as events`,
          [from],
        )
      ).rows[0],
    );
    const day = currentTradingDay(events, now());
    const morning = `${day}T07:00:00Z`;
    // The season, and the delivery that waits to be unloaded, belong to the current day.
    await pg.exec("set session_replication_role = replica");
    await pg.query("update public.products p set is_active = d.months is null or $1 = any (d.months) from demo.products d where d.product_id = p.id", [Number(day.slice(5, 7))]);
    await pg.query("update public.invoices set invoice_date = $1::date, created_at = $2, updated_at = $2 where status = 'draft'", [day, morning]);
    await pg.query("update public.invoice_lines set created_at = $1, updated_at = $1 where status = 'draft'", [morning]);
    await pg.query("update public.unloading_events set created_at = $1 where posted_to_ledger_at is null", [morning]);
    await pg.exec("set session_replication_role = origin");
    const products = ProductsSchema.parse(
      (
        await pg.query(
          `select p.id, p.name, p.category_bracket as category, (p.current_retail_price_per_kg * 100)::int as "priceCents", p.default_crate_weight_grams as "crateGrams",
                  d.cost::float8 as cost, d.daily_grams as "dailyGrams", d.basket_grams as "basketGrams", p.is_promo as "isPromo"
             from public.products p join demo.products d on d.product_id = p.id where p.is_active order by p.name`,
        )
      ).rows,
    );
    const catalogue = (await pg.query<{ id: string }>("select id from public.products order by name")).rows.map((p) => p.id);
    const sequences = (await pg.query<{ name: string }>("select schemaname || '.' || sequencename as name from pg_sequences where schemaname = 'public'")).rows.map((s) => s.name);
    const trade = tradeUpTo({ shops, products, events, supplierId: supplier_id }, day, history);
    const shop = new DemoShop(pg, day, events, trade, new VisitorCodec(secret, catalogue), sequences, now);
    await shop.catchUp();
    await pg.exec("analyze public.sales, public.sale_items, public.inventory_ledger, public.invoice_lines");
    return shop;
  }

  /** The shops have opened on a later day: this one no longer shows "today". */
  get isOver(): boolean {
    return currentTradingDay(this.events, this.now()) !== this.day;
  }

  close(): Promise<void> {
    return this.pg.close();
  }

  /** One request to the REST API, answered for the visitor whose browser sent `cookie`. */
  request(req: RestRequest, cookie: string): Promise<DemoAnswer> {
    const visitor = this.visitorOf(cookie);
    return this.exclusive(visitor.key, async () => {
      await this.catchUp();
      await this.mount(visitor);
      const name = req.segments[0] === "rpc" ? req.segments[1] : undefined;
      const rpc = VISITOR_RPCS.find((visitorRpc) => visitorRpc === name);
      if (rpc) return this.change(rpc, z.record(z.string(), z.unknown()).parse(JSON.parse(await req.readBody())), visitor);
      const response = await handleRest(this.db, req);
      return { response: STOCK_SNAPSHOTS.has(name) ? await this.upToNow(response, visitor) : response, cookie: null };
    });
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
    if (changes.length === 0) return { key: "", changes };
    this.lastVisitor = { key: cookie, changes };
    return this.lastVisitor;
  }

  private async change(rpc: VisitorRpc, args: Record<string, unknown>, visitor: Visitor): Promise<DemoAnswer> {
    const change: Change = { rpc, at: this.nextMoment(visitor), args };
    const next = this.codec.fit([...visitor.changes, change]);
    if (next === null) return { response: Response.json({ code: "DEMO_FULL", message: "DEMO_FULL" }, { status: 400 }), cookie: null };
    const response = await this.apply(change);
    if (!response.ok) return { response, cookie: null };
    // A repeated request changed nothing: the list stays as it is.
    const result: unknown = response.status === 204 ? null : await response.clone().json();
    const repeated = typeof result === "object" && result !== null && (Reflect.get(result, "duplicate") === true || Reflect.get(result, "already_resolved") === true);
    if (repeated) return { response, cookie: null };
    this.mounted = next.changes.length === visitor.changes.length + 1 ? next.text : OUTDATED;
    return { response, cookie: next.text };
  }

  /** Runs one change so that it writes the same rows every time (supabase/demo/clock.sql). */
  private async apply(change: Change): Promise<Response> {
    await this.pg.query(
      `select set_config('demo.now', $1, false), set_config('demo.seed', $2, false), set_config('demo.n', '0', false),
              (select count(setval(name::regclass, $3::text::bigint)) from unnest($4::text[]) as s (name))`,
      [new Date(change.at).toISOString(), String(change.at), String(rowNumber(change.at)), [...this.sequences]],
    );
    this.keep = true;
    try {
      const body = JSON.stringify(change.args);
      const url = new URL(`http://demo.invalid/rest/v1/rpc/${change.rpc}`);
      return await handleRest(this.db, { method: "POST", segments: ["rpc", change.rpc], url, headers: new Headers(), readBody: () => Promise.resolve(body), role: "service_role" });
    } finally {
      this.keep = false;
      await this.pg.exec("select set_config('demo.now', '', false), set_config('demo.seed', '', false)");
    }
  }

  /** Opens the visitor's own version of the shop, unless it is the one already open. */
  private async mount(visitor: Visitor): Promise<void> {
    if (this.mounted === visitor.key) return;
    await this.unmount();
    await this.pg.exec("begin");
    // Nobody's until every change is in: if one breaks, the next visitor must not get the rest.
    this.mounted = OUTDATED;
    for (const change of visitor.changes) {
      const response = await this.apply(change);
      // Yesterday's change may no longer fit today's shop: the rest still counts.
      if (!response.ok) log.info("public_demo.change_skipped", { rpc: change.rpc, status: response.status });
    }
    this.mounted = visitor.key;
    this.rolledBack += visitor.changes.length;
  }

  private async unmount(): Promise<void> {
    if (this.mounted === null) return;
    await this.pg.exec("rollback");
    this.mounted = null;
    if (this.rolledBack < VACUUM_AFTER_CHANGES) return;
    this.rolledBack = 0;
    await this.pg.exec("vacuum public.sales, public.sale_items, public.inventory_ledger");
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
  private async catchUp(): Promise<void> {
    const now = this.now();
    if (this.next.done || this.next.value.at > now) return;
    await this.unmount();
    const rows = emptyRows();
    for (; !this.next.done && this.next.value.at <= now; this.next = this.trade.next()) {
      for (const table of Object.keys(rows) as TradeTable[]) rows[table].push(...this.next.value.rows[table]);
    }
    await this.pg.exec("begin; set local session_replication_role = replica");
    for (const [table, columns] of Object.entries(TRADE_COLUMNS) as [TradeTable, string][]) {
      if (rows[table].length > 0) await this.pg.query(`copy public.${table} (${columns}) from '/dev/blob'`, [], { blob: new Blob([copyText(rows[table])]) });
    }
    await this.pg.exec("commit");
  }

  /** One request at a time; the ones of the visitor whose shop is open go first. */
  private exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({ key, run: () => fn().then(resolve, reject) });
      if (!this.busy) void this.work();
    });
  }

  private async work(): Promise<void> {
    this.busy = true;
    for (let inARow = 0; this.waiting.length > 0; ) {
      const same = inARow < MAX_IN_A_ROW ? this.waiting.findIndex((job) => job.key === this.mounted) : -1;
      inARow = same >= 0 ? inARow + 1 : 0;
      const [job] = this.waiting.splice(Math.max(same, 0), 1);
      await job.run();
    }
    this.busy = false;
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

/** The shop of this server instance: opened by the first request, and again every trading day. */
export async function demoShop(secret: string): Promise<DemoShop> {
  const store = globalThis as Store;
  const open = () => {
    const startedAt = performance.now();
    const entry = { opening: DemoShop.open(gunzipSync(built("shop.tar.gz")), secret), open: false };
    store[STORE] = entry;
    entry.opening.then(
      (shop) => {
        entry.open = true;
        log.info("public_demo.shop_opened", { ms: Math.round(performance.now() - startedAt), day: shop.day });
      },
      () => {
        if (store[STORE] === entry) forgetShop();
      },
    );
    return entry;
  };
  const current = store[STORE] ?? open();
  const shop = await current.opening;
  if (!shop.isOver) return shop;
  if (store[STORE] === current) {
    open();
    // Requests already on their way to the old one still finish.
    setTimeout(() => void shop.close().catch(() => undefined), 30_000).unref();
  }
  return demoShop(secret);
}

/** After an internal error: the next request starts from a fresh copy. */
export function forgetShop(): void {
  delete (globalThis as Store)[STORE];
}
