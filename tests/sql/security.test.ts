import { beforeAll, describe, expect, it } from "vitest";
import { asRole, createProduct, expectPgError, one, rows, setupTestDb, stockedProduct, value } from "./helpers";

const db = setupTestDb();
let productId: string;
const STAFF = { role: "authenticated", app_role: "staff", shop_id: 1 };
const OWNER = { role: "authenticated", app_role: "owner", shop_id: null };

const PUBLIC_TABLES = [
  "shops", "suppliers", "products", "invoices", "invoice_lines", "unloading_events", "inventory_ledger", "sales",
  "sale_items", "stock_transfers", "calendar_events", "purchase_baselines", "webhook_events", "cron_runs", "auth_pin_attempts",
  "feature_settings", "feature_setting_changes", "shop_closed_days", "shop_weekly_closings", "shop_stock_restarts", "manual_item_requests",
  "stock_counts", "stock_levels", "product_prices", "shop_closings", "till_events", "scale_bookings", "scale_reports", "scale_report_rows",
  "scale_codes", "scale_prices_set", "scale_list_start", "purchase_orders", "purchase_order_lines", "cash_counts", "cash_movements", "till_devices",
  "cash_verdicts", "till_names",
];
/** Every function in `public`, i.e. the whole RPC surface PostgREST exposes. */
const PUBLIC_RPCS = [
  "answer_silent_tablet", "approve_stock_transfer", "begin_pin_attempt", "buying_inputs", "cash_days", "claim_till_name", "claim_webhook_event", "close_leftover_line", "close_leftover_lines", "closing_info", "closing_overview", "create_manual_item", "create_manual_item_once", "daily_costed_sales", "daily_price_mismatches", "daily_shop_sales", "daily_spoilage", "day_close", "day_counts",
  "delete_unloading_event", "feature_settings_snapshot", "finish_cron_run", "forecast_inputs", "ingest_parsed_invoice", "inventory_snapshot",
  "mark_pin_attempt_succeeded", "mark_shop_not_opened", "note_cash_preview", "preview_cash_count", "price_book", "product_day_sales", "product_stock", "publish_invoice_lines", "record_sale", "record_spoilage", "record_unloading_event",
  "reject_stock_transfer", "report_sales_by_product_shop", "request_stock_transfer", "restart_shop_stock", "save_purchase_order", "scale_price_status", "set_draft_sold_by", "set_feature_settings", "set_min_units", "set_product_price", "set_shop_closed_weekdays", "set_usual_order",
  "shop_day_sales", "stock_currency", "stock_history", "submit_till_event", "till_seen", "till_snapshot", "try_start_cron_run", "typed_against_tickets", "void_cash_count", "void_scale_booking", "void_spoilage", "void_stock_counts",
];
const APP_READABLE =["shops", "products", "inventory_ledger", "stock_transfers", "calendar_events"];
const RECORD_SALE = "public.record_sale(smallint, public.payment_method, jsonb, uuid, timestamptz, text)";

beforeAll(async () => {
  productId = (await stockedProduct(db(), { name: "Naranja" })).productId;
  await db().query("insert into public.calendar_events (event_date, event_name) values ('2026-12-23', 'Evento de prueba')");
});

describe("schema hardening", () => {
  it("enables RLS on every public table", async () => {
    const tables = await rows<{ name: string; rls: boolean }>(
      db(),
      "select c.relname as name, c.relrowsecurity as rls from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1",
    );
    expect(tables.map((t) => t.name).sort()).toEqual([...PUBLIC_TABLES].sort());
    expect(tables.filter((t) => !t.rls)).toEqual([]);
  });

  it("makes every function SECURITY DEFINER with an empty search_path", async () => {
    const fns = await rows<{ name: string; definer: boolean; config: string[] | null }>(
      db(),
      `select n.nspname || '.' || p.proname as name, p.prosecdef as definer, p.proconfig as config
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'private')`,
    );
    expect(fns.length).toBeGreaterThan(30);
    expect(fns.filter((f) => !f.definer || !(f.config ?? []).includes('search_path=""')).map((f) => f.name)).toEqual([]);
  });

  it("grants EXECUTE on RPCs to service_role only, and on private helpers to nobody", async () => {
    const privileges = await rows<{ name: string; schema: string; anon: boolean; authenticated: boolean; service: boolean }>(
      db(),
      `select p.proname as name, n.nspname as schema,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'private')`,
    );
    const publicFns = privileges.filter((p) => p.schema === "public");
    expect(publicFns.map((p) => p.name).sort()).toEqual(PUBLIC_RPCS);
    expect(publicFns.filter((p) => p.anon || p.authenticated || !p.service).map((p) => p.name)).toEqual([]);
    expect(privileges.filter((p) => p.schema === "private" && (p.anon || p.authenticated || p.service)).map((p) => p.name)).toEqual([]);
  });

  it("creates the three views with security_invoker", async () => {
    const views = await rows<{ name: string; options: string[] }>(
      db(),
      "select relname as name, reloptions as options from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v' order by 1",
    );
    expect(views).toEqual([
      { name: "v_calendar_events", options: ["security_invoker=true"] },
      { name: "v_daily_shop_sales", options: ["security_invoker=true"] },
      { name: "v_shop_live_inventory", options: ["security_invoker=true"] },
    ]);
  });

  it("indexes every foreign key column (leading index column)", async () => {
    const unindexed = await rows<{ fk: string }>(
      db(),
      `select con.conname as fk
         from pg_constraint con
        where con.contype = 'f' and con.connamespace = 'public'::regnamespace
          and not exists (
            select 1 from pg_index i
             where i.indrelid = con.conrelid and (i.indkey::int2[])[0] = con.conkey[1]
          )`,
    );
    expect(unindexed).toEqual([]);
  });

  it("publishes products, inventory_ledger and stock_transfers to Realtime and creates the storage buckets", async () => {
    const published = await rows<{ t: string }>(db(), "select tablename as t from pg_publication_tables where pubname = 'supabase_realtime' order by 1");
    expect(published.map((p) => p.t)).toEqual(["inventory_ledger", "products", "stock_transfers"]);

    const buckets = await rows<{ id: string; public: boolean; size: number; mimes: string[] }>(
      db(),
      "select id, public, file_size_limit::int as size, allowed_mime_types as mimes from storage.buckets order by id",
    );
    expect(buckets.map(({ id, public: isPublic, size }) => ({ id, isPublic, size }))).toEqual([
      { id: "invoice-scans", isPublic: false, size: 10_485_760 },
      { id: "product-images", isPublic: true, size: 5_242_880 },
      { id: "unloading-photos", isPublic: false, size: 10_485_760 },
    ]);
    expect(buckets.find((b) => b.id === "invoice-scans")?.mimes).toContain("application/pdf");
    expect(buckets.find((b) => b.id === "product-images")?.mimes).toEqual(["image/webp", "image/jpeg", "image/png"]);
  });
});

describe("RLS for the PIN-derived realtime JWT (role authenticated)", () => {
  it("lets staff and owner read the 5 realtime/catalog tables and the calendar view", async () => {
    const calendarRows = await value<number>(db(), "(select count(*)::int from public.calendar_events)");
    expect(calendarRows).toBe(35); // 34 production rows (the calendar migrations) + 1 test row
    for (const claims of [STAFF, OWNER]) {
      const counts = await asRole(db(), "authenticated", claims, async (tx) => {
        const out: Record<string, number> = {};
        for (const t of APP_READABLE) out[t] = await value<number>(tx, `(select count(*)::int from public.${t})`);
        out.calendarView = await value<number>(tx, "(select count(*)::int from public.v_calendar_events where event_name = 'Evento de prueba')");
        return out;
      });
      expect(counts.shops).toBe(3);
      expect(counts.products).toBeGreaterThan(0);
      expect(counts.inventory_ledger).toBeGreaterThan(0);
      expect(counts.calendar_events).toBe(calendarRows);
      expect(counts.calendarView).toBe(1);
    }
  });

  it("does not tell a tablet how far the record was off: the row a count writes is the owner's", async () => {
    await db().query("select private.post_count(gen_random_uuid(), gen_random_uuid(), 1::smallint, $1, now(), null, 40000, null, null, false)", [productId]);
    const countRows = (claims: typeof STAFF | typeof OWNER) =>
      asRole(db(), "authenticated", claims, (tx) => value<number>(tx, "(select count(*)::int from public.inventory_ledger where movement_type = 'count')"));
    expect([await countRows(STAFF), await countRows(OWNER)]).toEqual([0, 1]);
    // Adding up what is left would give a tablet a wrong stock, and the difference with its own the owner's figure.
    for (const claims of [STAFF, OWNER]) {
      await expectPgError(asRole(db(), "authenticated", claims, (tx) => tx.query("select remaining_grams from public.v_shop_live_inventory")), /permission denied for view v_shop_live_inventory/);
    }
    // What it changed is undone, so the tests below see the stock they expect.
    await db().query("select private.void_count(id) from public.stock_counts");
  });

  it("returns no rows to an authenticated JWT without an app_role", async () => {
    const n = await asRole(db(), "authenticated", { role: "authenticated" }, (tx) => value<number>(tx, "(select count(*)::int from public.products)"));
    expect(n).toBe(0);
  });

  it("denies confidential tables (costs, sales) and the sales view to staff", async () => {
    for (const t of [
      "invoice_lines", "invoices", "suppliers", "sales", "sale_items", "unloading_events", "auth_pin_attempts", "cron_runs",
      "stock_counts", "stock_levels", "product_prices", "till_events", "shop_closings", "scale_bookings", "scale_reports", "scale_report_rows",
      "cash_counts", "cash_verdicts", "till_names",
    ]) {
      await expectPgError(
        asRole(db(), "authenticated", STAFF, (tx) => tx.query(`select * from public.${t}`)),
        new RegExp(`permission denied for table ${t}`),
      );
    }
    // security_invoker: the view runs with the caller's rights, which do not include sales.
    await expectPgError(
      asRole(db(), "authenticated", STAFF, (tx) => tx.query("select * from public.v_daily_shop_sales")),
      /permission denied for table sales/,
    );
  });

  it("denies every write to authenticated, including TRUNCATE (which ignores RLS)", async () => {
    await expectPgError(
      asRole(db(), "authenticated", OWNER, (tx) => tx.query("insert into public.products (name) values ('hack')")),
      /permission denied for table products/,
    );
    await expectPgError(
      asRole(db(), "authenticated", OWNER, (tx) => tx.query("update public.products set current_retail_price_per_kg = 0")),
      /permission denied for table products/,
    );
    await expectPgError(asRole(db(), "authenticated", OWNER, (tx) => tx.query("truncate public.sales")), /permission denied for table sales/);
  });

  it("cannot EXECUTE record_sale as anon or authenticated", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      await expectPgError(
        asRole(db(), role, STAFF, (tx) =>
          tx.query("select public.record_sale(1::smallint, 'cash', $1::jsonb)", [JSON.stringify([{ product_id: productId, grams_sold: 1, price_per_kg: 1 }])]),
        ),
        /permission denied for function record_sale/,
      );
    }
    expect(
      await value<boolean>(db(), `has_function_privilege('anon', '${RECORD_SALE}', 'execute') or has_function_privilege('authenticated', '${RECORD_SALE}', 'execute')`),
    ).toBe(false);
  });
});

describe("anon", () => {
  it("is denied everything", async () => {
    for (const t of [...PUBLIC_TABLES, "v_shop_live_inventory", "v_daily_shop_sales", "v_calendar_events"]) {
      await expectPgError(asRole(db(), "anon", null, (tx) => tx.query(`select 1 from public.${t} limit 1`)), /permission denied/);
    }
  });
});

describe("service_role", () => {
  it("can call RPCs and read everything, but cannot rewrite the ledger", async () => {
    const sale = await asRole(db(), "service_role", { role: "service_role" }, async (tx) => {
      const res = await value<{ duplicate: boolean }>(tx, "public.record_sale(1::smallint, 'bizum', $1::jsonb)", [
        JSON.stringify([{ product_id: productId, grams_sold: 10, price_per_kg: 1 }]),
      ]);
      const lines = await value<number>(tx, "(select count(*)::int from public.invoice_lines)");
      return { res, lines };
    });
    expect(sale.res.duplicate).toBe(false);
    expect(sale.lines).toBeGreaterThan(0);

    await expectPgError(
      asRole(db(), "service_role", null, (tx) => tx.query("update public.inventory_ledger set grams_delta = 1")),
      /permission denied for table inventory_ledger/,
    );
    await expectPgError(
      asRole(db(), "service_role", null, (tx) => tx.query("select private.normalize_name('x')")),
      /permission denied for schema private/,
    );
  });

  it("keeps trigger-maintained invariants on direct table writes (spoilage, unloading)", async () => {
    const spoil = await asRole(db(), "service_role", null, async (tx) => {
      await tx.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, note) values (1, $1, -300, 'spoilage', 'Merma')", [productId]);
      return value<number>(tx, "(select sum(grams_delta)::int from public.inventory_ledger where shop_id = 1 and product_id = $1)", [productId]);
    });
    expect(spoil).toBe(50_000 - 300);

    const draft = await createProduct(db(), { name: "Directo" });
    const unloaded = await asRole(db(), "service_role", null, async (tx) => {
      const inv = await one<{ id: string }>(tx, "insert into public.invoices (source) values ('manual') returning id");
      const line = await one<{ id: string }>(
        tx,
        "insert into public.invoice_lines (invoice_id, product_id, crates_bought, total_weight_grams, cost_per_kg, final_retail_price_per_kg) values ($1, $2, 4, 4000, 1, 1) returning id",
        [inv.id, draft],
      );
      await tx.query("insert into public.unloading_events (invoice_line_id, shop_id, confirmed_crates) values ($1, 2, 3)", [line.id]);
      return value<number>(tx, "(select crates_unloaded from public.invoice_lines where id = $1)", [line.id]);
    });
    expect(unloaded).toBe(3);
  });
});
