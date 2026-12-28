import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approveTransfer } from "@/app/admin/actions";
import { confirmUnloading, createManualItem, publishDrafts } from "@/app/admin/unloading/actions";
import { POST as postInvoices } from "@/app/api/ai/parse-invoices/route";
import { POST as postSale } from "@/app/api/pos/sales/route";
import { POST as postSpoilage } from "@/app/api/pos/spoilage/route";
import { POST as postTransfer } from "@/app/api/pos/transfers/route";
import { loginWithPin } from "@/app/login/actions";
import { saveClosingDays } from "@/components/admin/settings/actions";
import { loadDraftWorkspace } from "@/lib/admin/queries";
import { getSession } from "@/lib/auth/session";
import { DEVICE_COOKIE } from "@/lib/auth/device-token";
import { SESSION_COOKIE } from "@/lib/auth/session-token";
import { register } from "@/instrumentation";
import { visitorNetwork } from "@/lib/public-demo/config";
import { limitDemoWrite } from "@/lib/public-demo/limits";
import { resetSimulationThrottle, runDemoCatchUp } from "@/lib/public-demo/simulate";
import { asOwner, cookieJar, requestHeaders, resetRequest } from "../support/session";
import { clientFor, count, loadedDemo, markedProject, scalar } from "./harness";

/**
 * The guards of the public demo, end to end: a real database must never be written to or
 * wiped, and one visitor must not be able to spoil the demo for the others.
 */

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", async (original) => ({
  ...(await original<typeof import("@/lib/supabase/server")>()),
  getServiceClient: () => h.client,
}));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const REAL_OWNER_PIN = "8642";
const REAL_PRODUCT = "c0000000-0000-4000-8000-000000000001";

let pg: PGlite;
const use = (db: PGlite, latencyMs = 0) => {
  pg = db;
  h.client = clientFor(db, latencyMs);
};
const flag = (on: boolean) => {
  vi.stubEnv("PUBLIC_DEMO", on ? "1" : "");
  resetSimulationThrottle();
};
const from = (ip: string) => requestHeaders.set("x-forwarded-for", ip);

beforeEach(() => {
  resetRequest();
  from("198.51.100.9");
  vi.stubEnv("OWNER_PIN", REAL_OWNER_PIN);
  vi.stubEnv("STAFF_PIN", "9753");
  flag(true);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await pg?.close();
});

const json = (path: string, body: unknown) => new Request(`http://shop.test${path}`, { method: "POST", body: JSON.stringify(body) });
const productId = () => scalar<string>(pg, "(select id::text from public.products where is_active order by name limit 1)");

function sale(product: string, lines = 1, grams = 500) {
  return postSale(
    json("/api/pos/sales", {
      sale_id: randomUUID(),
      shop_id: 1,
      payment_method: "cash",
      sold_at: new Date().toISOString(),
      device_id: "pos-0b9c2f6e-1111-4222-8333-444455556666",
      items: Array.from({ length: lines }, () => ({ product_id: product, grams_sold: grams, price_per_kg: 2 })),
    }),
  );
}

const lastDevice = () => scalar<string>(pg, "(select device_id from public.sales order by received_at desc limit 1)");

const manualItem = (name: string, supplier: string | null) =>
  createManualItem({
    product_name: name,
    category_bracket: "Fruta",
    cost_per_kg: 1,
    total_weight_kg: 50,
    crate_weight_kg: 5,
    crates_by_shop: { "1": 4, "2": 3, "3": 3 },
    markup_percent: 35,
    final_retail_price_per_kg: 2,
    is_promo: false,
    supplier_name: supplier,
  });

async function publishAll() {
  const { drafts } = await loadDraftWorkspace();
  return publishDrafts({
    items: drafts.map((d) => ({
      invoice_line_id: d.invoice_line_id,
      markup_percent: d.markup_percent,
      final_retail_price_per_kg: d.final_retail_price_per_kg,
      is_promo: d.is_promo,
    })),
  });
}

function scan(files: number) {
  const form = new FormData();
  for (let i = 0; i < files; i++) {
    form.append("files", new File([new Uint8Array([0xff, 0xd8, 0xff, 0, ...new Array<number>(i).fill(0)])], `${i}.jpg`, { type: "image/jpeg" }));
  }
  return postInvoices(new Request("http://demo.test/api/ai/parse-invoices", { method: "POST", body: form }));
}

const rowsNow = async () => ({
  sales: await count(pg, "sales"),
  ledger: await count(pg, "inventory_ledger"),
  invoices: await count(pg, "invoices"),
  products: await count(pg, "products"),
});

/** The demo is dead on this database: no PIN, no simulation, no wipe. */
async function expectDemoBlocked(): Promise<void> {
  const before = await rowsNow();
  flag(true);
  cookieJar.clear();
  expect(await loginWithPin({ pin: "1234", next: null })).toMatchObject({ ok: false, error: { code: "WRONG_PIN" } });
  expect(await loginWithPin({ pin: REAL_OWNER_PIN, next: null })).toMatchObject({ ok: true });
  await pg.exec("update public.public_demo_state set last_tick_at = null, simulated_until = null where id");
  await runDemoCatchUp();
  expect(await scalar<string>(pg, "public.public_demo_tick()->>'status'")).toBe("not_demo");
  expect(await scalar<string>(pg, "public.public_demo_reset()")).toBe("blocked");
  expect(await rowsNow()).toEqual(before);
}

describe("real data is never simulated over or wiped", () => {
  async function realShopStarts(): Promise<void> {
    await pg.exec(`insert into public.products (id, name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active)
      values ('${REAL_PRODUCT}', 'Cereza Picota del Jerte', 'Fruta', 5000, 4.37, true)`);
  }

  it("on a marked real project, once the shop has its own data", async () => {
    use(await markedProject());
    flag(false);
    await realShopStarts();
    await asOwner();
    expect((await sale(REAL_PRODUCT)).status).toBe(200);
    await expectDemoBlocked();
  });

  it("records a real till's own id when the flag is wrongly set", async () => {
    use(await markedProject());
    await loginWithPin({ pin: "1234", next: null });
    await realShopStarts();
    await asOwner();
    expect((await sale(REAL_PRODUCT)).status).toBe(200);
    expect(await lastDevice()).toBe("pos-0b9c2f6e-1111-4222-8333-444455556666");
    await expectDemoBlocked();
  });

  it("asks the database at the moment of each write, not an earlier answer", async () => {
    use(await loadedDemo());
    await asOwner();
    expect((await sale(await productId())).status).toBe(200);
    expect(await lastDevice()).toBe("public-demo-till");
    await realShopStarts();
    expect((await sale(REAL_PRODUCT)).status).toBe(200);
    expect(await lastDevice()).toBe("pos-0b9c2f6e-1111-4222-8333-444455556666");
  });

  it("when the real app is pointed at the demo database and takes a delivery", async () => {
    use(await loadedDemo());
    flag(false);
    await asOwner();
    expect(await manualItem("Cereza Picota del Jerte", "Frutas Reales del Mercado S.A.")).toMatchObject({ ok: true });
    await expectDemoBlocked();
  });

  const onlyProduct = async () => `(select id from public.products order by name limit 1)`;
  it.each([
    ["a delivery of a known product without a supplier", async () => `select public.create_manual_item(jsonb_build_object('product_name','Naranja','category_bracket','Fruta','cost_per_kg',1,'total_weight_grams',15000,'crates_by_shop',jsonb_build_object('1',1),'markup_percent',35,'final_retail_price_per_kg',2,'is_promo',false))`],
    ["an unsigned waste entry", async () => `select public.record_spoilage(gen_random_uuid(), 1::smallint, ${await onlyProduct()}, 100, null)`],
    ["an unsigned transfer request", async () => `select public.request_stock_transfer(2::smallint, 3::smallint, ${await onlyProduct()}, 1, 'Caja Shop 3')`],
    ["a product of its own", async () => `insert into public.products (name) values ('Algo real')`],
    ["a supplier of its own", async () => `insert into public.suppliers (name) values ('Proveedor real')`],
    ["a switch of Funciones", async () => `select public.set_feature_settings('[{"key":"waste","shop_id":1,"enabled":false}]', 0, 'owner')`],
    ["a sale without a device id", async () => `select public.record_sale(1::smallint, 'cash', jsonb_build_array(jsonb_build_object('product_id', ${await onlyProduct()}, 'grams_sold', 100, 'price_per_kg', 1)))`],
  ])("counts %s as real data", async (_what, statement) => {
    use(await loadedDemo());
    expect(await scalar<boolean>(pg, "public.public_demo_foreign_data()")).toBe(false);
    await pg.exec(await statement());
    expect(await scalar<boolean>(pg, "public.public_demo_marker()")).toBe(false);
    expect(await scalar<string>(pg, "public.public_demo_reset()")).toBe("blocked");
  });

  it("keeps the shops' closing days, which every visitor's advice depends on", async () => {
    use(await markedProject());
    await asOwner();
    expect(await saveClosingDays({ shops: [{ shop_id: 1, weekdays: [0, 1] }] })).toMatchObject({ ok: false, error: { code: "DEMO_LIMIT", message: expect.stringContaining("días de cierre") } });
    expect(await count(pg, "shops", "closed_weekdays = '{}'")).toBe(3);
    // A real shop sets them.
    flag(false);
    await asOwner();
    expect(await saveClosingDays({ shops: [{ shop_id: 1, weekdays: [0, 1] }] })).toMatchObject({ ok: true });
  });

  it("never takes anything a visitor can do for real data", async () => {
    use(await loadedDemo());
    await loginWithPin({ pin: "1234", next: null });
    const product = await productId();
    expect((await sale(product)).status).toBe(200);
    expect((await postSpoilage(json("/api/pos/spoilage", { event_id: randomUUID(), shop_id: 1, product_id: product, grams: 100, note: "x" }))).status).toBe(201);
    expect((await postTransfer(json("/api/pos/transfers", { from_shop_id: 2, to_shop_id: 3, product_id: product, crates_requested: 1 }))).status).toBe(201);
    const pending = await scalar<string>(pg, "(select id::text from public.stock_transfers where status = 'pending' limit 1)");
    expect(await approveTransfer({ transfer_id: pending })).toMatchObject({ ok: true });
    expect(await manualItem("naranja", null)).toMatchObject({ ok: true });
    expect(await manualItem("Kiwi", "texto de un visitante")).toMatchObject({ ok: true });
    // Enough scans to meet both canned suppliers and the one new product.
    for (let files = 1; files <= 6; files++) expect((await scan(files)).status).toBe(200);
    expect(await count(pg, "products", "lower(name) = 'granada mollar'")).toBe(1);
    const line = await scalar<string>(pg, "(select id::text from public.invoice_lines where status = 'draft' and crates_bought > crates_unloaded limit 1)");
    expect(
      await confirmUnloading({ invoice_line_id: line, shop_id: 1, confirmed_crates: 1, ai_detected_crates: null, photo_url: null, product_image_url: null }),
    ).toMatchObject({ ok: true });
    expect(await publishAll()).toMatchObject({ ok: true });
    expect(await scalar<boolean>(pg, "public.public_demo_marker()")).toBe(true);
    await pg.exec("update public.public_demo_state set last_tick_at = null where id");
    await pg.exec("select public.public_demo_tick()");
    expect(await scalar<string>(pg, "public.public_demo_reset()")).toBe("reset");
    expect(await scalar<boolean>(pg, "public.public_demo_marker()")).toBe(true);
  }, 120_000);
});

describe("one visitor cannot spoil it for the others", () => {
  it("keeps the drafts few enough for Approve & Push, however many scans arrive together", async () => {
    use(await loadedDemo(), 5);
    await asOwner();
    const statuses: number[] = [];
    for (let batch = 0; batch < 3; batch++) statuses.push(...(await Promise.all(Array.from({ length: 8 }, () => scan(8)))).map((r) => r.status));
    expect(statuses).toContain(422);
    expect(await count(pg, "invoice_lines", "status = 'draft'")).toBeLessThanOrEqual(150);
    expect(await manualItem("Naranja", null)).toMatchObject({ ok: false, error: { message: expect.stringContaining("sin publicar") } });
    expect(await publishAll()).toMatchObject({ ok: true });
    expect(await manualItem("Naranja", null)).toMatchObject({ ok: true });
  }, 120_000);

  it("counts a whole IPv6 /64 as one visitor", async () => {
    use(await loadedDemo());
    let refused = 0;
    for (let host = 1; host <= 3; host++) {
      from(`2001:db8:abcd:12::${host}`);
      for (let i = 0; i < 50; i++) await limitDemoWrite().catch(() => refused++);
    }
    expect(refused).toBe(30); // 120 an hour between them
    from("2001:db8:abcd:13::1");
    await expect(limitDemoWrite()).resolves.toBeUndefined();
  });

  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["2001:0DB8:ABCD:0012:1:2:3:4", "2001:db8:abcd:12::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["unknown", "unknown"],
  ])("counts %s as %s", async (ip, network) => {
    use(await markedProject());
    expect(visitorNetwork(ip)).toBe(network);
  });

  it("never leaves more than 5 transfer requests pending per shop, even when they arrive together", async () => {
    use(await loadedDemo(), 20);
    await asOwner();
    await pg.exec("update public.stock_transfers set status = 'rejected', resolved_at = now() where status = 'pending'");
    const products = (await pg.query<{ id: string }>("select id from public.products where is_active order by name limit 12")).rows;
    const results = await Promise.all(
      products.map(({ id }) => postTransfer(json("/api/pos/transfers", { from_shop_id: 2, to_shop_id: 1, product_id: id, crates_requested: 2 }))),
    );
    expect(await count(pg, "stock_transfers", "status = 'pending' and to_shop_id = 1")).toBe(5);
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 422)).toHaveLength(7);
  });

  it("keeps only the newest 1000 successful logins", async () => {
    use(await loadedDemo());
    await pg.exec("insert into public.auth_pin_attempts (client_key, succeeded) select 'k', true from generate_series(1, 1005)");
    await pg.exec("insert into public.auth_pin_attempts (client_key, succeeded) values ('wrong', false)");
    expect(await loginWithPin({ pin: "5678", next: "/pos/1" })).toMatchObject({ ok: true });
    expect(await count(pg, "auth_pin_attempts", "succeeded")).toBe(1000);
    expect(await count(pg, "auth_pin_attempts", "not succeeded")).toBe(1);
  });
});

describe("a shop that ran setup.sql by mistake and removed the mark", () => {
  it.each([
    ["removed", "delete from public.public_demo_state where true"],
    ["blocked", "update public.public_demo_state set reset_blocked_at = now() where id"],
  ])("is not held back by the demo's caps once the mark is %s", async (_how, statement) => {
    use(await loadedDemo());
    await pg.exec(statement);
    const product = `(select id from public.products where is_active order by name limit 1)`;
    for (let i = 0; i < 7; i++) {
      await pg.exec(`insert into public.stock_transfers (from_shop_id, to_shop_id, product_id, crates_requested, grams_amount) select 2, 1, ${product}, 1, 1000`);
    }
    await pg.exec(`insert into public.invoice_lines (invoice_id, product_id, raw_product_name, crates_bought, total_weight_grams, cost_per_kg, markup_percent, final_retail_price_per_kg)
      select (select id from public.invoices limit 1), ${product}, 'x', 1, 1000, 1, 1, 2 from generate_series(1, 160)`);
    await pg.exec("insert into public.auth_pin_attempts (client_key, succeeded) select 'k', false from generate_series(1, 1005)");
    await pg.exec("update public.auth_pin_attempts set succeeded = true where true");
    expect(await count(pg, "auth_pin_attempts")).toBe(1005);
  });
});

describe("demo cookies", () => {
  it("stop working when the database is no longer a demo, and no device is trusted", async () => {
    use(await loadedDemo());
    await loginWithPin({ pin: "1234", next: null });
    const session = cookieJar.get(SESSION_COOKIE)!;
    expect(cookieJar.has(DEVICE_COOKIE)).toBe(false);
    expect(await getSession()).toMatchObject({ role: "owner", demo: true });

    const other = await markedProject();
    await other.exec("delete from public.public_demo_state where true");
    await pg.close();
    use(other);
    cookieJar.set(SESSION_COOKIE, session);
    expect(await getSession()).toBeNull();
    expect(await manualItem("ANY TEXT THE VISITOR WANTS", null)).toMatchObject({ ok: false });
    expect(await count(pg, "products")).toBe(0);
  });
});

describe("start-up (src/instrumentation.ts)", () => {
  /** supabase-js does not throw when the server is away: it answers with an error. */
  const down = () => {
    const answer = Promise.resolve({ data: null, error: { code: "", message: "TypeError: fetch failed" } });
    h.client = { rpc: () => Object.assign(answer, { abortSignal: () => answer }) };
  };
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://demo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.stubEnv("CRON_SECRET", "c".repeat(32));
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:t");
    vi.stubEnv("TELEGRAM_OWNER_CHAT_ID", "1");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "s".repeat(20));
  });

  it("refuses to run the real shop on a demo database, even a blocked one", async () => {
    use(await markedProject());
    flag(false);
    await expect(register()).rejects.toThrow(/set up as a public demo[\s\S]*must not hold real sales/);
    await pg.exec("update public.public_demo_state set reset_blocked_at = now() where id");
    await expect(register()).rejects.toThrow(/set up as a public demo/);
  });

  it("starts the real shop on its own database, and when the database cannot be asked", async () => {
    use(await markedProject());
    await pg.exec("delete from public.public_demo_state where true");
    flag(false);
    await expect(register()).resolves.toBeUndefined();
    down();
    await expect(register()).resolves.toBeUndefined();
  });

  it("refuses real credentials on the demo, and says to unset the flag rather than delete them", async () => {
    use(await markedProject());
    const refusal = await register().then(() => "", (e: Error) => e.message);
    expect(refusal).toMatch(/GEMINI_API_KEY, TELEGRAM_BOT_TOKEN/);
    expect(refusal).toMatch(/unset PUBLIC_DEMO and keep the credentials/);
    expect(refusal).not.toMatch(/remove|delete/i);
  });

  it("starts a wrongly flagged shop when the database cannot be asked", async () => {
    use(await markedProject());
    down();
    await expect(register()).resolves.toBeUndefined();
  });
});
