import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { approveTransfer } from "@/app/admin/actions";
import { changeFeatureSwitches, restoreFeatureDefaults } from "@/app/admin/ajustes/actions";
import { confirmUnloading, createManualItem, publishDrafts } from "@/app/admin/unloading/actions";
import { POST as analyzeCratePhoto } from "@/app/api/ai/analyze-crate-photo/route";
import { POST as parseInvoices } from "@/app/api/ai/parse-invoices/route";
import { GET as morningForecast } from "@/app/api/cron/morning-forecast/route";
import { GET as nightlyReport } from "@/app/api/cron/nightly-report/route";
import { POST as notifyTransfer } from "@/app/api/notifications/transfer-request/route";
import { GET as inventory } from "@/app/api/pos/inventory/route";
import { POST as sales } from "@/app/api/pos/sales/route";
import { POST as spoilage } from "@/app/api/pos/spoilage/route";
import { POST as transfers } from "@/app/api/pos/transfers/route";
import { loadDashboard } from "@/lib/admin/dashboard-data";
import type { RecordSaleRequest, ShopId } from "@/lib/contracts";
import { DEMO_SERVICE_ROLE_KEY } from "@/lib/demo/config";
import type { FeatureKey } from "@/lib/features/registry";
import { paymentMethodsOn, type FeatureChange } from "@/lib/features/resolve";
import { featureOn, loadFeatureMenu, loadFeatureOverrides } from "@/lib/features/server";
import { SaleQueue } from "@/lib/offline/sale-queue";
import { MemorySaleStore } from "@/lib/offline/sale-store";
import { TYPED_WEIGHT_NOTE } from "@/lib/pos/spoilage-client";
import { parseTypedWeight } from "@/lib/pos/weighing";
import { BASE_URL, demoFetch, setupDemoEnv, type DemoEnv } from "../demo/helpers";
import { asOwner, asStaff, resetRequest } from "../support/session";

/**
 * The switches end to end against the real migrations and seed (the demo backend): the
 * route handlers, actions, jobs and the offline queue, called directly, as a browser or a
 * script would. Database roles and grants are tested in tests/sql/feature-switches.test.ts
 * (the demo backend does not switch roles).
 */

const backend = vi.hoisted(() => ({
  client: null as unknown,
  /** "METHOD path" of every request the app sent to the database. */
  requests: [] as string[],
  /** Simulated faults. */
  settingsUnreadable: false,
  oldDatabase: false,
}));

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/server")>()),
  getServiceClient: () => backend.client,
}));

const NARANJA = "b1000000-0000-4000-8000-000000000001";
const MANDARINA = "b1000000-0000-4000-8000-000000000002";
const CRON_SECRET = "cron-secret-for-the-feature-tests-0123456789";

let env: DemoEnv;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function countedFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const path = new URL(request.url).pathname.replace(/^.*\/rest\/v1\//, "");
  backend.requests.push(`${request.method} ${path}`);
  if (backend.settingsUnreadable && /feature_settings/.test(path)) return json(500, { code: "XX000", message: "boom" });
  if (backend.oldDatabase && path === "rpc/till_snapshot") return json(404, { code: "PGRST202", message: "not found" });
  return demoFetch(request);
}

function client(key: string): SupabaseClient {
  return createClient(BASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: countedFetch } });
}

async function rows<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  return env.db.query<T>(sql);
}

const set = (key: FeatureKey, shop_id: ShopId | null, enabled: boolean): FeatureChange => ({ key, shop_id, enabled });

/** The owner moves switches through the menu's action. */
async function change(...changes: FeatureChange[]): Promise<void> {
  resetRequest();
  await asOwner();
  const { revision } = await loadFeatureMenu(0);
  expect(await changeFeatureSwitches({ expected_revision: revision, changes })).toEqual({ ok: true, data: null });
}

async function actAs(who: ShopId | "owner"): Promise<void> {
  resetRequest();
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
  if (who === "owner") await asOwner();
  else await asStaff(who);
}

function post(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

function cron(path: string): Request {
  return new Request(`http://localhost${path}?dry_run=1`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
}

async function errorCode(response: Response): Promise<string | undefined> {
  return ((await response.json()) as { error?: { code?: string } }).error?.code;
}

function sale(payment_method: RecordSaleRequest["payment_method"], price_per_kg = 1.79): RecordSaleRequest {
  return { sale_id: randomUUID(), shop_id: 1, payment_method, items: [{ product_id: NARANJA, grams_sold: 500, price_per_kg }], sold_at: new Date().toISOString() };
}

const writeOff = (grams = 250, note?: string) => spoilage(post("/api/pos/spoilage", { event_id: randomUUID(), shop_id: 1, product_id: NARANJA, grams, note }));

const askFor = (product_id: string) => transfers(post("/api/pos/transfers", { from_shop_id: 2, to_shop_id: 1, product_id, crates_requested: 1 }));

async function poll(): Promise<{ inventory: Array<{ shop_id: number }>; transfers: unknown[]; products: unknown[]; features?: unknown[] }> {
  const response = await inventory(new Request("http://localhost/api/pos/inventory"));
  expect(response.status).toBe(200);
  return response.json();
}

const manualItem = (is_promo = false) => ({
  request_id: randomUUID(),
  product_name: `Higo de prueba ${randomUUID().slice(0, 6)}`,
  category_bracket: "Fruta" as const,
  cost_per_kg: 1.2,
  total_weight_kg: 10,
  crate_weight_kg: 5,
  crates_by_shop: { "1": 1, "2": 1, "3": 0 },
  markup_percent: 50,
  final_retail_price_per_kg: 2.4,
  is_promo,
  supplier_name: null,
});

const shopsInPoll = async () => [...new Set((await poll()).inventory.map((r) => r.shop_id))].sort();

beforeAll(async () => {
  env = await setupDemoEnv();
  backend.client = client(DEMO_SERVICE_ROLE_KEY);
});

afterAll(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  backend.settingsUnreadable = false;
  backend.oldDatabase = false;
  await env.db.query("delete from public.feature_settings where not baseline");
  await loadFeatureOverrides();
  backend.requests.length = 0;
  resetRequest();
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  // setupDemoEnv() set it for the whole file.
  process.env.DEMO_MODE = "1";
});

describe("who may change the switches", () => {
  it("only the owner: a till's session and no session change nothing", async () => {
    const before = (await loadFeatureMenu(0)).revision;
    for (const who of [null, 1] as const) {
      resetRequest();
      if (who !== null) await asStaff(who);
      const code = who === null ? "UNAUTHENTICATED" : "FORBIDDEN";
      expect(await changeFeatureSwitches({ expected_revision: before, changes: [set("waste", 1, false)] })).toMatchObject({ ok: false, error: { code } });
      expect(await restoreFeatureDefaults({ expected_revision: before })).toMatchObject({ ok: false, error: { code } });
    }
    expect(await rows("select * from public.feature_settings where not baseline")).toEqual([]);
  });

  it("records who changed what, and refuses locked switches and the last payment method", async () => {
    await change(set("waste", 2, false));
    const [latest] = (await loadFeatureMenu(1)).changes;
    expect(latest).toMatchObject({ key: "waste", shop_id: 2, old_enabled: null, new_enabled: false, changed_by: "owner" });
    expect(Date.now() - Date.parse(latest.changed_at)).toBeLessThan(60_000);

    await actAs("owner");
    const { revision } = await loadFeatureMenu(0);
    expect(await changeFeatureSwitches({ expected_revision: revision, changes: [set("sales_sync", null, false)] })).toMatchObject({
      ok: false,
      error: { code: "FEATURE_LOCKED" },
    });
    expect(
      await changeFeatureSwitches({ expected_revision: revision, changes: [set("payment_cash", 1, false), set("payment_card", 1, false), set("payment_bizum", 1, false)] }),
    ).toMatchObject({ ok: false, error: { code: "LAST_PAYMENT_METHOD" } });
  });

  it("restores the defaults, keeping the history", async () => {
    await change(set("waste", 1, false), set("offers", null, false));
    await actAs("owner");
    const menu = await loadFeatureMenu(0);
    expect(await restoreFeatureDefaults({ expected_revision: menu.revision })).toEqual({ ok: true, data: null });
    expect(await featureOn("waste", 1)).toBe(true);
    expect(await featureOn("offers")).toBe(true);
    expect((await loadFeatureMenu(2)).changes.map((c) => c.new_enabled)).toEqual([null, null]);
  });

  it("applies one of two edits made at the same time and tells the other", async () => {
    await actAs("owner");
    const { revision } = await loadFeatureMenu(0);
    // Together they would leave shop 1 without a payment method.
    const results = await Promise.all([
      changeFeatureSwitches({ expected_revision: revision, changes: [set("payment_cash", 1, false), set("payment_card", 1, false)] }),
      changeFeatureSwitches({ expected_revision: revision, changes: [set("payment_bizum", 1, false)] }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ error: { code: "SETTINGS_CONFLICT" } });
    expect(paymentMethodsOn(await loadFeatureOverrides(), 1).length).toBeGreaterThan(0);
  });

  it("ignores a key it does not know", async () => {
    await env.db.query("insert into public.feature_settings (key, shop_id, enabled, updated_by) values ('from_a_newer_version', null, false, 'owner')");
    expect(await featureOn("waste", 1)).toBe(true);
    expect((await writeOffAs(1)).status).toBe(201);
  });
});

async function writeOffAs(shop: ShopId): Promise<Response> {
  await actAs(shop);
  return writeOff();
}

describe("off is refused on a direct call, and on again works with the data intact", () => {
  const ledger = () => rows<{ n: number }>("select count(*)::int as n from public.inventory_ledger").then((r) => r[0].n);

  it("waste", async () => {
    await change(set("waste", 1, false));
    await actAs(1);
    const before = await ledger();
    const refused = await writeOff();
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe("FEATURE_OFF");
    expect(await ledger()).toBe(before);

    await change(set("waste", 1, true));
    expect((await writeOffAs(1)).status).toBe(201);
    expect(await ledger()).toBe(before + 1);
  });

  it("other shops' stock", async () => {
    await change(set("other_shop_stock", 1, false));
    await actAs(1);
    expect(await shopsInPoll()).toEqual([1]);
    await actAs("owner");
    expect(await shopsInPoll()).toEqual([1, 2, 3]);

    await change(set("other_shop_stock", 1, true));
    await actAs(1);
    expect(await shopsInPoll()).toEqual([1, 2, 3]);
  });

  it("transfers: no new request, the pending ones wait", async () => {
    await actAs(1);
    expect((await askFor(NARANJA)).status).toBe(201);
    const [pending] = await rows<{ id: string }>(`select id from public.stock_transfers where status = 'pending' and product_id = '${NARANJA}' and to_shop_id = 1`);

    await change(set("transfers", 1, false), set("transfers", 2, false), set("transfers", 3, false));
    await actAs(1);
    const refused = await askFor(MANDARINA);
    expect(refused.status).toBe(403);
    expect((await poll()).transfers).toEqual([]);
    const renotify = await notifyTransfer(post("/api/notifications/transfer-request", { transfer_id: pending.id }));
    expect(renotify.status).toBe(403);
    await actAs("owner");
    expect(await approveTransfer({ transfer_id: pending.id })).toMatchObject({ ok: false, error: { code: "FEATURE_OFF" } });
    expect((await rows(`select status from public.stock_transfers where id = '${pending.id}'`))[0]).toEqual({ status: "pending" });

    await change(set("transfers", 1, true), set("transfers", 2, true), set("transfers", 3, true));
    await actAs(1);
    expect((await poll()).transfers.length).toBeGreaterThan(0);
    await actAs("owner");
    expect(await approveTransfer({ transfer_id: pending.id })).toMatchObject({ ok: true });
  });

  it("transfers: never below zero where the screens say that the till is on", async () => {
    const stock = async (shop: number) => Number((await rows<{ grams: string }>(`select coalesce(sum(grams_delta), 0)::text as grams from public.inventory_ledger where shop_id = ${shop} and product_id = '${NARANJA}'`))[0].grams);
    for (const shop of [1, 2, 3] as const) {
      const [{ on }] = await rows<{ on: boolean }>(`select private.till_is_on(${shop}::smallint) as on`);
      expect([shop, on]).toEqual([shop, await featureOn("till", shop)]);
    }
    const [before, crate] = [await stock(1), 15_000];
    expect(before).toBeGreaterThan(0);
    await actAs(2);
    const asked = await transfers(post("/api/pos/transfers", { from_shop_id: 1, to_shop_id: 2, product_id: NARANJA, crates_requested: Math.floor(before / crate) + 1 }));
    expect(asked.status).toBe(201);
    const { transfer } = (await asked.json()) as { transfer: { id: string } };
    await actAs("owner");
    expect(await approveTransfer({ transfer_id: transfer.id })).toMatchObject({ ok: false, error: { code: "TRANSFER_EXCEEDS_STOCK" } });
    expect(await stock(1)).toBe(before);
  });

  it("goods added by hand", async () => {
    await change(set("manual_items", null, false));
    await actAs("owner");
    const before = await ledger();
    expect(await createManualItem(manualItem())).toMatchObject({ ok: false, error: { code: "FEATURE_OFF" } });
    expect(await ledger()).toBe(before);
    await change(set("manual_items", null, true));
    await actAs("owner");
    expect(await createManualItem(manualItem())).toMatchObject({ ok: true });
  });

  it("offers: nothing new is marked, and stored marks survive publishing", async () => {
    await change(set("offers", null, false));
    await actAs("owner");
    const added = await createManualItem(manualItem(true));
    expect(added).toMatchObject({ ok: true });
    const productId = added.ok ? added.data.product_id : "";
    expect((await rows(`select is_promo from public.products where id = '${productId}'`))[0]).toEqual({ is_promo: false });

    const [draft] = await rows<{ id: string; product_id: string }>("select id, product_id from public.invoice_lines where status = 'draft' limit 1");
    await env.db.query(`update public.products set is_promo = true where id = '${draft.product_id}'`);
    const published = await publishDrafts({ items: [{ invoice_line_id: draft.id, markup_percent: 40, final_retail_price_per_kg: 3.1, is_promo: false }] });
    expect(published).toMatchObject({ ok: true });
    expect((await rows(`select is_promo from public.products where id = '${draft.product_id}'`))[0]).toEqual({ is_promo: true });
  });

  it("invoice and crate scans, and confirming crates", async () => {
    await change(set("invoice_scan", null, false), set("crate_scan", null, false));
    await actAs("owner");
    for (const route of [parseInvoices, analyzeCratePhoto]) {
      const refused = await route(new Request("http://localhost/api/ai", { method: "POST", body: new FormData() }));
      expect(refused.status).toBe(403);
      expect(await errorCode(refused)).toBe("FEATURE_OFF");
    }
    const [line] = await rows<{ id: string }>("select id from public.invoice_lines limit 1");
    const confirm = { invoice_line_id: line.id, shop_id: 1 as const, confirmed_crates: 1, ai_detected_crates: null, photo_url: null, product_image_url: null };
    const before = await ledger();
    expect(await confirmUnloading(confirm)).toMatchObject({ ok: false, error: { code: "FEATURE_OFF" } });
    expect(await ledger()).toBe(before);

    await change(set("invoice_scan", null, true), set("crate_scan", null, true));
    await actAs("owner");
    for (const route of [parseInvoices, analyzeCratePhoto]) {
      const answered = await route(new Request("http://localhost/api/ai", { method: "POST", body: new FormData() }));
      expect(await errorCode(answered)).not.toBe("FEATURE_OFF");
    }
  });

  it("messages: the jobs skip and no transfer alert is sent", async () => {
    await change(set("owner_messages", null, false));
    await actAs(1);
    const asked = await askFor(MANDARINA);
    expect(asked.status).toBe(201);
    expect(await asked.json()).toMatchObject({ notification: { delivered: false } });
    const [pending] = await rows<{ id: string }>(`select id from public.stock_transfers where status = 'pending' and product_id = '${MANDARINA}'`);
    expect((await notifyTransfer(post("/api/notifications/transfer-request", { transfer_id: pending.id }))).status).toBe(403);
    for (const run of [nightlyReport(cron("/api/cron/nightly-report")), morningForecast(cron("/api/cron/morning-forecast"))]) {
      expect(await (await run).json()).toMatchObject({ sent: false, skipped: "FEATURE_OFF" });
    }
  });

  it.each([
    ["nightly_report", nightlyReport, "/api/cron/nightly-report", "report"],
    ["buying_advice", morningForecast, "/api/cron/morning-forecast", "forecast"],
  ] as const)("%s", async (key, job, path, payload) => {
    await change(set(key, null, false));
    await actAs("owner");
    expect(await (await job(cron(path))).json()).toMatchObject({ skipped: "FEATURE_OFF" });
    expect(await rows("select * from public.cron_runs where run_date = (now() at time zone 'Europe/Madrid')::date and status = 'running'")).toEqual([]);
    await change(set(key, null, true));
    await actAs("owner");
    const body = (await (await job(cron(path))).json()) as Record<string, unknown>;
    expect(body.skipped).toBeUndefined();
    expect(body[payload]).toBeDefined();
  });

  it("off-list price flag: the price is still stored, only the flag is hidden", async () => {
    await actAs(1);
    expect((await sales(post("/api/pos/sales", sale("cash", 0.5)))).status).toBe(200);
    const mismatches = async () => {
      await actAs("owner");
      const body = (await (await nightlyReport(cron("/api/cron/nightly-report"))).json()) as { report: { price_mismatches: unknown[] } };
      return body.report.price_mismatches.length;
    };
    expect(await mismatches()).toBeGreaterThan(0);
    await change(set("price_mismatch", null, false));
    expect(await mismatches()).toBe(0);
    backend.requests.length = 0;
    expect((await loadDashboard(new Date(), { priceMismatches: false })).priceMismatches).toEqual([]);
    expect(backend.requests).not.toContain("POST rpc/daily_price_mismatches");
    await change(set("price_mismatch", null, true));
    expect(await mismatches()).toBeGreaterThan(0);
  });
});

describe("a sale is never refused or stopped by a switch", () => {
  it("accepts a sale queued offline before its payment method and till were switched off", async () => {
    let online = false;
    const queue = new SaleQueue({
      store: new MemorySaleStore(),
      locks: null,
      broadcast: null,
      fetchImpl: async (url, init) => {
        if (!online) throw new TypeError("Failed to fetch");
        return sales(new Request(`http://localhost${url}`, init));
      },
    });
    const queued = sale("card");
    await actAs(1);
    await queue.enqueue(queued);
    await queue.flush({ force: true });
    await queue.refresh();
    expect(queue.getSnapshot().pendingCount).toBe(1);

    await change(set("payment_card", 1, false), set("till", 1, false));
    await actAs(1);
    online = true;
    expect(await queue.flush({ force: true })).toMatchObject({ sent: 1, failed: 0 });
    await queue.refresh();
    expect(queue.getSnapshot()).toMatchObject({ pendingCount: 0, failedCount: 0 });
    expect((await rows(`select payment_method from public.sales where id = '${queued.sale_id}'`))[0]).toEqual({ payment_method: "card" });
  });

  it("records a sale without reading the switches, even when they cannot be read", async () => {
    await actAs(1);
    backend.settingsUnreadable = true;
    backend.requests.length = 0;
    expect((await sales(post("/api/pos/sales", sale("bizum")))).status).toBe(200);
    expect(backend.requests).toEqual(["POST rpc/record_sale"]);
  });
});

describe("when the switches cannot be read", () => {
  it("keeps the last ones read", async () => {
    await change(set("waste", 1, false));
    await actAs(1);
    await loadFeatureOverrides();
    backend.settingsUnreadable = true;
    expect(await featureOn("waste", 1)).toBe(false);
    expect((await writeOff()).status).toBe(403);
    expect(await featureOn("waste", 2)).toBe(true);
  });

  it("uses the defaults on a server that never read them", async () => {
    await change(set("waste", 1, false));
    vi.resetModules();
    const fresh = await import("@/lib/features/server");
    backend.settingsUnreadable = true;
    expect(await fresh.featureOn("waste", 1)).toBe(true);
  });

  it("keeps every till on when nothing was ever read", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/features/server");
    backend.settingsUnreadable = true;
    for (const shop of [1, 2, 3] as const) expect(await fresh.featureOn("till", shop)).toBe(true);
  });

  it("keeps serving the stock before the migration is applied, without switches", async () => {
    await actAs(1);
    backend.oldDatabase = true;
    const data = await poll();
    expect(data.inventory.length).toBeGreaterThan(0);
    expect(data.features).toBeUndefined();
    expect(backend.requests).toContain("POST rpc/inventory_snapshot");
  });

  it("takes a demo's defaults from its database, never from being a demo", async () => {
    // This one sells on the tablet in Shops 1 and 2, with the simulator; Shop 3 sells on its scales (supabase/seed.sql).
    expect(await Promise.all([1, 2, 3].map((shop) => featureOn("till", shop as ShopId)))).toEqual([true, true, false]);
    expect(await Promise.all([1, 2, 3].map((shop) => featureOn("scale_simulator", shop as ShopId)))).toEqual([true, true, true]);
    const demo = backend.client;
    const empty = { data: [], error: null };
    backend.client = { from: () => ({ select: async () => empty }) };
    expect(process.env.DEMO_MODE).toBe("1");
    try {
      expect(await featureOn("scale_simulator", 1)).toBe(false);
      expect(await featureOn("till", 1)).toBe(false);
      expect(await featureOn("scale", 1)).toBe(true);
    } finally {
      backend.client = demo;
    }
  });
});

describe("cost on the till", () => {
  it("adds no request to the stock poll, and one small read to a merma", async () => {
    await actAs(1);
    backend.requests.length = 0;
    const data = await poll();
    expect(data.features).toBeDefined();
    expect(backend.requests.map((r) => r.split("?")[0]).sort()).toEqual(["GET products", "GET stock_transfers", "POST rpc/till_snapshot"]);

    backend.requests.length = 0;
    expect((await writeOff()).status).toBe(201);
    expect(backend.requests.map((r) => r.split("?")[0])).toEqual(["GET feature_settings", "POST rpc/record_spoilage"]);
  });
});

describe("every till switched off, from start to finish", () => {
  it("keeps waste, stock, transfers, deliveries, prices, buying and reports working", async () => {
    const before = sale("cash");
    await change(set("till", 1, false), set("till", 2, false), set("till", 3, false));
    const overrides = await loadFeatureOverrides();
    for (const shop of [1, 2, 3] as const) expect(paymentMethodsOn(overrides, shop)).toEqual([]);

    // A sale charged before is still accepted.
    await actAs(1);
    expect((await sales(post("/api/pos/sales", before))).status).toBe(200);

    // The tablet still gets its catalogue and stock.
    const data = await poll();
    expect(data.products.length).toBeGreaterThan(0);
    expect(await shopsInPoll()).toEqual([1, 2, 3]);

    // A merma with a typed weight.
    const typed = parseTypedWeight("0,350");
    expect(typed).toEqual({ ok: true, grams: 350 });
    expect((await writeOff(350, TYPED_WEIGHT_NOTE)).status).toBe(201);
    expect((await rows("select grams_delta, note from public.inventory_ledger where movement_type = 'spoilage' order by id desc limit 1"))[0]).toEqual({
      grams_delta: -350,
      note: TYPED_WEIGHT_NOTE,
    });

    // A transfer, asked for by the tablet and approved by the owner.
    expect((await askFor(NARANJA)).status).toBeLessThan(300);
    const [pending] = await rows<{ id: string }>("select id from public.stock_transfers where status = 'pending' and to_shop_id = 1 order by requested_at desc limit 1");
    await actAs("owner");
    expect(await approveTransfer({ transfer_id: pending.id })).toMatchObject({ ok: true });

    // A delivery and its price; the day's numbers, the report and the buying advice.
    const delivered = await createManualItem(manualItem());
    expect(delivered).toMatchObject({ ok: true });
    expect((await loadDashboard()).draftCount).toBeGreaterThanOrEqual(0);
    for (const [job, path, payload] of [
      [nightlyReport, "/api/cron/nightly-report", "report"],
      [morningForecast, "/api/cron/morning-forecast", "forecast"],
    ] as const) {
      const body = (await (await job(cron(path))).json()) as Record<string, unknown>;
      expect(body.skipped).toBeUndefined();
      expect(body[payload]).toBeDefined();
    }

    // And back on: everything returns as it was.
    await change(set("till", 1, true), set("till", 2, true), set("till", 3, true));
    expect(paymentMethodsOn(await loadFeatureOverrides(), 1)).toEqual(["cash", "card", "bizum"]);
  });
});
