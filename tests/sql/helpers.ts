import { fileURLToPath } from "node:url";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect } from "vitest";
import { QuestionSchema, TillEventAnswerSchema, TillEventRequestSchema, type Question, type TillEventAnswer } from "@/lib/closing/events";
import type { SaleItemInput } from "@/lib/contracts";
import { migrationFiles as projectMigrationFiles, readScript, schemaScripts } from "../../scripts/lib/schema.mjs";

/**
 * PGlite harness for the SQL test suites: a fresh in-process Postgres per suite built
 * from schemaScripts() (scripts/lib/schema.mjs: supabase/local-stubs.sql, then every
 * migration in name order, like `supabase db push`, the demo backend and
 * scripts/gen-db-types.mjs) and, optionally, the demo seed.
 */

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

export const SQL_FILES = {
  init: "supabase/migrations/20261216000000_init.sql",
  calendar: "supabase/migrations/20261216000100_calendar.sql",
  seed: "supabase/seed.sql",
} as const;

/** Every supabase/migrations/*.sql file, relative to ROOT, in application (name) order. */
export function migrationFiles(): string[] {
  return projectMigrationFiles(ROOT);
}

export function readSql(relativePath: string): string {
  return readScript(ROOT, relativePath).sql;
}

export type Db = PGlite | Transaction;

/** Applies every migration again (they are re-runnable). */
export async function applyMigrations(db: PGlite): Promise<void> {
  for (const file of migrationFiles()) await db.exec(readSql(file));
}

/**
 * `clock`: Postgres' clock and random ids can be set (setNow), as in the public demo
 * (supabase/demo/clock.sql). `files`: other migrations than all of them.
 */
export async function createTestDb(options: { seed?: boolean; clock?: boolean; files?: readonly string[] } = {}): Promise<PGlite> {
  const db = await PGlite.create();
  if (options.clock) {
    await db.exec(readSql("supabase/demo/clock.sql"));
    // What the migrations themselves write is then the same every time: the shops, the calendar.
    await setNow(db, "2026-10-01T06:00:00Z", "schema");
  }
  const [stubs] = schemaScripts(ROOT);
  await db.exec(stubs.sql);
  for (const file of options.files ?? migrationFiles()) await db.exec(readSql(file));
  if (options.seed) await db.exec(readSql(SQL_FILES.seed));
  return db;
}

/** Moves the clock of a database made with `clock`. The same `ids` give the same random ids from here on; "" real ones. */
export async function setNow(db: Db, instant: string, ids = ""): Promise<void> {
  await db.query("select set_config('demo.now', $1, false), set_config('demo.seed', $2, false), set_config('demo.n', '0', false)", [instant, ids]);
}

/**
 * One database for the whole test file: `const db = setupTestDb();` then `db()` in the tests.
 * When the schema fails to apply, the suite reports that error once: there is nothing to close.
 */
export function setupTestDb(options: { seed?: boolean } = {}): () => PGlite {
  let db: PGlite | undefined;
  beforeAll(async () => {
    db = await createTestDb(options);
  });
  afterAll(async () => {
    await db?.close();
  });
  return () => {
    if (!db) throw new Error("The test database was not created: see the error of beforeAll.");
    return db;
  };
}

export async function rows<T>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

export async function one<T>(db: Db, sql: string, params: unknown[] = []): Promise<T> {
  const result = await rows<T>(db, sql, params);
  if (result.length !== 1) throw new Error(`Expected exactly one row, got ${result.length}: ${sql}`);
  return result[0];
}

/** Runs `select <expr> as r` and returns r (jsonb comes back already parsed). */
export async function value<T = unknown>(db: Db, expression: string, params: unknown[] = []): Promise<T> {
  return (await one<{ r: T }>(db, `select ${expression} as r`, params)).r;
}

/** Shape of the errors PGlite throws for a RAISE / constraint violation. */
export interface PgError {
  message: string;
  code?: string;
  detail?: string;
  constraint?: string;
}

function isPgError(err: unknown): err is PgError {
  return typeof err === "object" && err !== null && "message" in err && typeof err.message === "string";
}

/** Awaits `promise`, expects it to fail with message `message`, returns the error. */
export async function expectPgError(promise: Promise<unknown>, message: string | RegExp): Promise<PgError> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  if (!isPgError(caught)) throw new Error(`Expected a database error matching ${String(message)}, got success`);
  if (typeof message === "string") expect(caught.message).toBe(message);
  else expect(caught.message).toMatch(message);
  return caught;
}

/** Our RPC convention: message = CODE, SQLSTATE P0001. */
export async function expectRpcError(promise: Promise<unknown>, code: string): Promise<PgError> {
  const err = await expectPgError(promise, code);
  expect(err.code).toBe("P0001");
  return err;
}

// ---------------------------------------------------------------------------
// Fixtures built through the real RPCs
// ---------------------------------------------------------------------------

export interface ProductFixture {
  name: string;
  category?: string;
  crateWeightGrams?: number;
  pricePerKg?: number;
  active?: boolean;
}

/**
 * Says where shops sell. A new database has every till off, and then today counts as a day without
 * sales per product from 06:00 on: a test about current stock that does not say so passes only at night.
 */
export async function setTills(db: Db, shops: readonly number[], enabled = true): Promise<void> {
  await db.query(
    `insert into public.feature_settings (key, shop_id, enabled, updated_by) select 'till', s, $2, 'test' from unnest($1::smallint[]) s
     on conflict (key, shop_id, baseline) do update set enabled = excluded.enabled`,
    [shops, enabled],
  );
}

/** The Madrid weekdays a shop opens (0 = Sunday), known since `since`. */
export async function setOpeningDays(db: Db, shop: number, weekdays: readonly number[], since: string): Promise<void> {
  const closed = [0, 1, 2, 3, 4, 5, 6].filter((w) => !weekdays.includes(w));
  // As if it had never been anything else: a change would hold from today on.
  await db.query("update public.shops set closed_weekdays = null, closed_weekdays_since = null where id = $1", [shop]);
  await db.query("update public.shops set closed_weekdays = $2, closed_weekdays_since = $3 where id = $1", [shop, closed, since]);
}
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6] as const;

/** A Madrid wall-clock time as an ISO instant. */
export async function madridInstant(db: Db, day: string, time: string): Promise<string> {
  return value<string>(db, "to_char((($1 || ' ' || $2)::timestamp at time zone 'Europe/Madrid') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')", [day, time]);
}

/** One entry of a tablet's queue, as the route sends it. `at`: when it was made (default: now, by the database's clock). */
export async function submitEntry(db: Db, kind: string, shop: number, day: string, payload: object, o: { at?: string; actor?: "staff" | "owner"; id?: string; unsent?: number } = {}): Promise<TillEventAnswer> {
  const now = await value<string>(db, "to_char(now() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')");
  const request = TillEventRequestSchema.parse({ event_id: o.id ?? crypto.randomUUID(), kind, shop_id: shop, day, occurred_at: o.at ?? now, sent_at: now, unsent_sales: o.unsent ?? 0, payload });
  return TillEventAnswerSchema.parse(await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ ...request, actor: o.actor ?? "staff" })]));
}

/** What an entry was refused with: the code, or the question that is still open. */
export async function refusal(entry: Promise<unknown>): Promise<string | Question> {
  const err = await entry.then(() => null, (e: PgError) => e);
  if (err === null) throw new Error("The entry was stored.");
  return err.message === "ANSWER_NEEDED" ? QuestionSchema.parse(JSON.parse(err.detail ?? "null")) : err.message;
}

export async function createProduct(db: Db, p: ProductFixture): Promise<string> {
  // "Envasados" is what is sold by unit; its case, price and offer are the test's to add. An older schema knows neither.
  const unit = p.category === "Envasados";
  const row = await one<{ id: string }>(
    db,
    `insert into public.products (name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active${unit ? ", sold_by" : ""})
     values ($1, $2::public.product_category, $3, $4, $5${unit ? ", 'unit'" : ""}) returning id`,
    [p.name, p.category ?? "Fruta", p.crateWeightGrams ?? 10_000, unit ? 0 : (p.pricePerKg ?? 2), p.active ?? true],
  );
  return row.id;
}

export interface LineInput {
  name: string;
  category?: string;
  crates: number;
  grams: number;
  cost: number;
  price: number;
  markup?: number;
  brand?: string | null;
  needsReview?: boolean;
}

export interface IngestResult {
  invoice_id: string;
  duplicate: boolean;
  lines: { invoice_line_id: string; product_id: string; product_name: string; needs_review: boolean }[];
}

export function invoicePayload(opts: { supplier?: string; taxId?: string | null; number?: string | null; date?: string; lines: LineInput[] }) {
  return {
    supplier_name: opts.supplier ?? "Proveedor Test S.L.",
    supplier_tax_id: opts.taxId ?? null,
    invoice_number: opts.number ?? null,
    invoice_date: opts.date,
    source_image_paths: ["invoice-scans/test/1.jpg"],
    lines: opts.lines.map((l) => ({
      raw_product_name: l.name.toUpperCase(),
      normalized_product_name: l.name,
      category_bracket: l.category ?? "Fruta",
      brand_on_invoice: l.brand ?? null,
      crates_bought: l.crates,
      total_weight_grams: l.grams,
      cost_per_kg: l.cost,
      markup_percent: l.markup,
      final_retail_price_per_kg: l.price,
      needs_review: l.needsReview,
    })),
  };
}

export async function ingest(db: Db, payload: unknown): Promise<IngestResult> {
  return value<IngestResult>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify(payload)]);
}

export async function unload(db: Db, lineId: string, shopId: number, crates: number, aiCrates: number | null = null) {
  return value<{
    unloading_event_id: string;
    crates_unloaded: number;
    remaining_unallocated_crates: number;
    posted_to_ledger: boolean;
  }>(db, "public.record_unloading_event($1::uuid, $2::smallint, $3::int, $4::int, $5::text)", [
    lineId,
    shopId,
    crates,
    aiCrates,
    null,
  ]);
}

export interface PublishResult {
  published: { invoice_line_id: string; product_id: string; ledger_rows: number; grams_posted: number }[];
  skipped: { invoice_line_id: string; reason: string }[];
}

export async function publish(
  db: Db,
  items: { invoice_line_id: string; markup_percent?: number; final_retail_price_per_kg: number; is_promo?: boolean }[],
): Promise<PublishResult> {
  const payload = items.map((i) => ({ markup_percent: 35, is_promo: false, ...i }));
  return value<PublishResult>(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify(payload)]);
}

/** One published line with all its crates unloaded at `shopId`: stock = grams. */
export async function stockedProduct(
  db: Db,
  opts: { name: string; shopId?: number; crates?: number; grams?: number; cost?: number; price?: number; category?: string },
): Promise<{ productId: string; lineId: string }> {
  const crates = opts.crates ?? 5;
  const res = await ingest(
    db,
    invoicePayload({
      lines: [
        {
          name: opts.name,
          category: opts.category,
          crates,
          grams: opts.grams ?? 50_000,
          cost: opts.cost ?? 1.5,
          price: opts.price ?? 2.5,
        },
      ],
    }),
  );
  const line = res.lines[0];
  await unload(db, line.invoice_line_id, opts.shopId ?? 1, crates);
  await publish(db, [{ invoice_line_id: line.invoice_line_id, final_retail_price_per_kg: opts.price ?? 2.5 }]);
  return { productId: line.product_id, lineId: line.invoice_line_id };
}

/** A weighed line or, for packaged goods, units. */
export type SaleItem = SaleItemInput;

export async function recordSale(
  db: Db,
  opts: { shopId: number; items: SaleItem[]; saleId?: string; soldAt?: string; payment?: string; deviceId?: string | null },
): Promise<{ sale_id: string; total_amount: number; duplicate: boolean }> {
  return value(
    db,
    `public.record_sale(
       p_shop_id => $1::smallint,
       p_payment_method => $2::public.payment_method,
       p_items => $3::jsonb,
       p_sale_id => coalesce($4::uuid, gen_random_uuid()),
       p_sold_at => coalesce($5::timestamptz, now()),
       p_device_id => $6::text)`,
    [opts.shopId, opts.payment ?? "cash", JSON.stringify(opts.items), opts.saleId ?? null, opts.soldAt ?? null, opts.deviceId ?? null],
  );
}

export async function stockGrams(db: Db, shopId: number, productId: string): Promise<number> {
  return value<number>(
    db,
    "coalesce((select sum(grams_delta) from public.inventory_ledger where shop_id = $1 and product_id = $2), 0)::int",
    [shopId, productId],
  );
}

/**
 * Runs `fn` inside a transaction as `role` with the given JWT claims (like
 * PostgREST does), then rolls back. If `fn` throws, PGlite rolls back and rethrows.
 */
export async function asRole<T>(
  db: PGlite,
  role: "anon" | "authenticated" | "service_role",
  claims: Record<string, unknown> | null,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : ""]);
    await tx.exec(`set local role ${role}`);
    const result = await fn(tx);
    await tx.rollback();
    return result;
  });
}
