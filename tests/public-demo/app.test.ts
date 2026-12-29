import type { PGlite } from "@electric-sql/pglite";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { approveTransfer } from "@/app/admin/actions";
import { changeFeatureSwitches } from "@/app/admin/ajustes/actions";
import { changePrice, closeLeftovers, confirmUnloading, createManualItem, publishDrafts } from "@/app/admin/unloading/actions";
import { POST as analyzeCratePhoto } from "@/app/api/ai/analyze-crate-photo/route";
import { POST as parseInvoices } from "@/app/api/ai/parse-invoices/route";
import { GET as morningForecast } from "@/app/api/cron/morning-forecast/route";
import { GET as nightlyReport } from "@/app/api/cron/nightly-report/route";
import { GET as getInventory } from "@/app/api/pos/inventory/route";
import { POST as postSale } from "@/app/api/pos/sales/route";
import { POST as postTransfer } from "@/app/api/pos/transfers/route";
import { POST as botWebhook } from "@/app/api/webhooks/bot/route";
import { loginWithPin } from "@/app/login/actions";
import { LoginForm } from "@/app/login/LoginForm";
import LoginPage from "@/app/login/page";
import { saveClosingDays } from "@/components/admin/settings/actions";
import { ErrorScreen } from "@/components/ui/ErrorScreen";
import { loadTransfers } from "@/lib/admin/dashboard-data";
import { loadDraftWorkspace } from "@/lib/admin/queries";
import { requireOwner } from "@/lib/auth/session";
import { AnalyzeCratePhotoResponseSchema, ParseInvoicesResponseSchema, type ParseInvoicesResponse } from "@/lib/contracts";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureMenu, loadFeatureOverrides } from "@/lib/features/server";
import { PosInventoryResponseSchema } from "@/lib/pos/schemas";
import { restartDemo } from "@/lib/public-demo/actions";
import { createDemoClient, openDemoShop } from "@/lib/public-demo/client";
import { demoShop, DemoShop, isShopOpen } from "@/lib/public-demo/engine";
import { VISITOR_COOKIES } from "@/lib/public-demo/visitor";
import { loadShops, loadShopsOrLabels } from "@/lib/supabase/shops";
import { buildShop } from "../../scripts/build-public-demo.mjs";
import { elements } from "../support/elements";
import { cookieJar, resetRequest } from "../support/session";

/** The app's own routes, actions and loaders as a visitor of the public demo uses them. */

const h = vi.hoisted(() => ({ client: null as unknown, responseEnded: false }));
vi.mock("@/lib/supabase/server", async (original) => ({
  ...(await original<typeof import("@/lib/supabase/server")>()),
  getServiceClient: () => h.client, // what a demo build's getServiceClient() is
}));
vi.mock("next/headers", async () => {
  const request = (await import("../support/session")).nextHeadersMock();
  return {
    ...request,
    cookies: async () => {
      if (h.responseEnded) throw new Error("Route /admin used `cookies()` inside `after()` while rendering. This is not supported."); // as Next does
      return request.cookies();
    },
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// As in a server that was packed without it: the demo never opens a photo.
vi.mock("sharp", () => {
  throw new Error("Could not load the picture library");
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: () => {},
}));

const SECRET = "secret-of-this-test-build-0123456789";
let folder: string;
/** The next request finds no open shop, as on a server that has just started. */
const startNewServer = () => void delete (globalThis as Record<symbol, unknown>)[Symbol.for("huerta.public-demo.shop")];
const databaseOf = (shop: DemoShop) => (shop as unknown as { pg: PGlite }).pg;
const outside = vi.fn();

type Cookies = Array<[string, { value: string }]>;
const browser = (): Cookies => [...cookieJar.entries()];
function visit(cookies: Cookies = []): void {
  cookieJar.clear();
  for (const [name, cookie] of cookies) cookieJar.set(name, cookie);
}
const post = (body: unknown) => new Request("http://demo.test/", { method: "POST", body: JSON.stringify(body) });
const asManager = async () => expect(await loginWithPin({ pin: "1234", next: null })).toMatchObject({ ok: true, data: { redirectTo: "/admin" } });
/** What a till shows (max_ledger_id only says up to which moment). */
const stock = async () => ({ ...PosInventoryResponseSchema.parse(await (await getInventory(new Request("http://demo.test/"))).json()), max_ledger_id: 0 });
const changesInBrowser = () => VISITOR_COOKIES.map((name) => cookieJar.get(name)?.value ?? "").join("").length;

beforeAll(async () => {
  // A deployment: what the build leaves in .public-demo, next to the running server.
  folder = mkdtempSync(path.join(tmpdir(), "huerta-demo-"));
  mkdirSync(path.join(folder, ".public-demo"));
  const built = await buildShop();
  writeFileSync(path.join(folder, ".public-demo/shop.tar.gz"), gzipSync(built.folder, { level: 1 }));
  writeFileSync(path.join(folder, ".public-demo/first-screens.json"), JSON.stringify(built.firstScreens));
  vi.spyOn(process, "cwd").mockReturnValue(folder);
});
afterAll(() => {
  startNewServer();
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => {
  resetRequest();
  vi.stubEnv("PUBLIC_DEMO", "1");
  vi.stubEnv("PUBLIC_DEMO_SECRET", SECRET);
  vi.stubGlobal("fetch", outside);
  h.client = createDemoClient();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(process, "cwd").mockReturnValue(folder);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  expect(outside).not.toHaveBeenCalled(); // nothing ever leaves the server
});

describe("the first screens", () => {
  it("are answered before the shop is open, with what the shop would say", async () => {
    startNewServer();
    const [shops, switches] = [await loadShopsOrLabels(createDemoClient(), "launcher"), await loadFeatureOverrides()];
    expect(isShopOpen()).toBe(false);
    expect(shops.map((s) => s.name)).toEqual(["Tienda 1", "Tienda 2", "Tienda 3"]);
    expect(([1, 2, 3] as const).map((shop) => isOn(switches, "till", shop))).toEqual([true, true, false]);

    await openDemoShop();
    expect(isShopOpen()).toBe(true);
    expect(await loadShops(createDemoClient())).toEqual(shops);
    expect(await loadFeatureOverrides()).toEqual(switches);
    expect(switches).toHaveLength(9); // the till, the simulated scale and the drawer's count of each shop
  });
});

describe("the PIN screen", () => {
  const offered = async (next: string) => elements(await LoginPage({ searchParams: Promise.resolve({ next }) })).find((e) => e.type === LoginForm)?.props.demoPin;

  it("offers the published PIN of the door it stands at, and none in a real shop", async () => {
    expect([await offered("/pos/2"), await offered("/admin")]).toEqual(["5678", "1234"]);
    vi.stubEnv("PUBLIC_DEMO", "");
    expect([await offered("/pos/2"), await offered("/admin")]).toEqual([null, null]);
  });
});

describe("a visitor", () => {
  it("enters with the published PINs only, however often anybody mistypes them", async () => {
    vi.stubEnv("OWNER_PIN", "9999");
    for (let i = 0; i < 8; i++) expect(await loginWithPin({ pin: "9999", next: null })).toMatchObject({ ok: false, error: { code: "WRONG_PIN" } });
    await asManager();
    await expect(requireOwner()).resolves.toMatchObject({ role: "owner" });
    expect(await loginWithPin({ pin: "5678", next: "/pos/2" })).toMatchObject({ ok: true, data: { redirectTo: "/pos/2" } });
  });

  it("sells, asks for crates and approves them, publishes prices and sets the shop up, and nobody else sees it", async () => {
    // The clock stands still: a server that has just started holds the same invented customers, not one more.
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    startNewServer();
    await asManager();
    const before = await stock();
    // What Tienda 1 has most of: it can give a crate away, whatever time it is.
    const most = before.inventory.filter((r) => r.shop_id === 1).reduce((a, b) => (b.remaining_grams > a.remaining_grams ? b : a));
    const product = before.products.find((p) => p.id === most.product_id)!;
    const grams = (s: typeof before, shop: number) => s.inventory.find((r) => r.shop_id === shop && r.product_id === product.id)!.remaining_grams;

    const sale = { sale_id: crypto.randomUUID(), shop_id: 1, payment_method: "card", sold_at: new Date().toISOString(), device_id: "tablet", items: [{ product_id: product.id, grams_sold: 1230, price_per_kg: product.current_retail_price_per_kg }] };
    expect((await postSale(post(sale))).status).toBe(200);
    expect(await (await postSale(post(sale))).json()).toMatchObject({ duplicate: true });
    const asked = await postTransfer(post({ from_shop_id: 1, to_shop_id: 2, product_id: product.id, crates_requested: 1 }));
    expect(asked.status).toBe(201);
    const { transfer, notification } = (await asked.json()) as { transfer: { id: string }; notification: { delivered: boolean } };
    expect(notification.delivered).toBe(false);
    expect(await approveTransfer({ transfer_id: transfer.id })).toMatchObject({ ok: true, data: { status: "approved" } });
    // Its row stays on the dashboard with the answer. (Yesterday's, turned down at 09:00, are there for ten minutes too.)
    expect((await loadTransfers()).transfers.filter((t) => t.status !== "rejected").map((t) => [t.id === transfer.id, t.status])).toEqual([[false, "pending"], [false, "pending"], [true, "approved"]]);

    const { drafts, openPublished } = await loadDraftWorkspace();
    expect(drafts.length).toBeGreaterThan(3);
    // Release 1: the kiwi crate that was left over is taken off the list, and one price is changed with no delivery.
    expect(openPublished.map((l) => [l.product_name, l.crates_bought - l.crates_unloaded])).toEqual([["Kiwi", 1]]);
    expect(await closeLeftovers({ invoice_line_ids: [openPublished[0]!.invoice_line_id], reason: "not_arrived" })).toMatchObject({ ok: true });
    const items = drafts.map((d) => ({ invoice_line_id: d.invoice_line_id, markup_percent: 40, final_retail_price_per_kg: 4.5, is_promo: false }));
    expect(await publishDrafts({ items })).toMatchObject({ ok: true });
    const typed = { product_name: "Kumquat <b>de casa</b>", category_bracket: "Fruta", cost_per_kg: 2, total_weight_kg: 12, crate_weight_kg: 6, crates_by_shop: { "1": 1, "2": 1, "3": 0 }, markup_percent: 50, final_retail_price_per_kg: 3.13, is_promo: false, supplier_name: null, request_id: "7c1f0c52-6a2e-4a0b-8f0d-2b3c4d5e6f70" } as const;
    expect(await createManualItem(typed)).toMatchObject({ ok: true });
    expect(await changePrice({ product_id: product.id, price_per_kg: 9.87 })).toMatchObject({ ok: true });
    expect(await saveClosingDays({ shops: [{ shop_id: 1, weekdays: [0] }, { shop_id: 2, weekdays: [0, 1] }, { shop_id: 3, weekdays: [] }] })).toMatchObject({ ok: true });
    const { revision } = await loadFeatureMenu(5);
    expect(await changeFeatureSwitches({ expected_revision: revision, changes: [{ key: "waste", shop_id: 1, enabled: false }] })).toMatchObject({ ok: true });

    const mine = await stock();
    expect([grams(mine, 1), grams(mine, 2)]).toEqual([grams(before, 1) - 1230 - product.default_crate_weight_grams, grams(before, 2) + product.default_crate_weight_grams]);
    expect((await loadDraftWorkspace()).drafts.map((d) => d.product_name)).toEqual(["Kumquat <b>de casa</b>"]);
    expect((await loadFeatureMenu(5)).changes).toHaveLength(1);
    expect((await loadDraftWorkspace()).openPublished.map((l) => l.invoice_line_id)).not.toContain(openPublished[0]!.invoice_line_id);
    expect(mine.products.find((p) => p.id === product.id)!.current_retail_price_per_kg).toBe(9.87);
    const me = browser();

    visit();
    await asManager();
    expect(await stock()).toEqual(before);
    expect((await loadDraftWorkspace()).drafts).toHaveLength(drafts.length);
    expect(await loadFeatureMenu(5)).toMatchObject({ changes: [] });

    visit(me); // the same browser, on a server that has just started
    startNewServer();
    expect(await stock()).toEqual(mine);
    expect((await loadDraftWorkspace()).openPublished.map((l) => l.invoice_line_id)).not.toContain(openPublished[0]!.invoice_line_id);
    expect(await restartDemo()).toEqual({ ok: true, data: null });
    expect(changesInBrowser()).toBe(0);
    expect(await stock()).toEqual(before);
  });

  it("who leaves before a page is complete makes none of its last reads fail", async () => {
    h.responseEnded = true;
    try {
      expect((await loadDraftWorkspace()).drafts.length).toBeGreaterThan(0);
    } finally {
      h.responseEnded = false;
    }
  });

  it("gets a canned scan of any photo, and nothing of it is kept", async () => {
    await asManager();
    const before = (await loadDraftWorkspace()).drafts.length;
    const form = new FormData();
    const jpeg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
    form.append("files", new File([jpeg], "factura.jpg", { type: "image/jpeg" }));
    const answer = await parseInvoices(new Request("http://demo.test/", { method: "POST", body: form }));
    expect(answer.status).toBe(200);
    expect((await loadDraftWorkspace()).drafts.length).toBeGreaterThan(before);
    expect(JSON.stringify(await createDemoClient().from("invoices").select("source_image_paths"))).not.toContain("invoice-scans");
  });

  it("finds two requests waiting on the dashboard, signed by the shop that asks", async () => {
    const waiting = (await loadTransfers()).transfers.filter((t) => t.status === "pending");
    expect(waiting).toHaveLength(2);
    expect(waiting.map((t) => t.requested_by)).toEqual(waiting.map((t) => `Caja Tienda ${t.to_shop_id}`));
  });
});

describe("machines", () => {
  it("cannot run the scheduled jobs or the bot, even with a shop's own secrets", async () => {
    vi.stubEnv("CRON_SECRET", "a-shop-cron-secret-0001");
    const cron = new Request("http://demo.test/", { headers: { authorization: "Bearer a-shop-cron-secret-0001" } });
    expect((await nightlyReport(cron)).status).toBe(401);
    expect((await morningForecast(cron)).status).toBe(401);
    expect((await botWebhook(new Request("http://demo.test/", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "x" }, body: "{}" }))).status).toBeGreaterThanOrEqual(400);
  });
});

describe("what a visitor scans", () => {
  const JPEG = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  /** A file of its own size: the invented answer depends on it. */
  const file = (extra: number) => new File([Buffer.concat([JPEG, Buffer.alloc(extra, 1)])], "foto.jpg", { type: "image/jpeg" });
  async function scan(...files: File[]): Promise<ParseInvoicesResponse["invoices"]> {
    const form = new FormData();
    for (const one of files) form.append("files", one);
    const answer = await parseInvoices(new Request("http://demo.test/", { method: "POST", body: form }));
    expect(answer.status).toBe(200);
    return ParseInvoicesResponseSchema.parse(await answer.json()).invoices;
  }

  it("is an invoice of one supplier, with only what that supplier sells and the weights of its crates", async () => {
    await asManager();
    const { data } = await createDemoClient().from("products").select("name, default_crate_weight_grams, category_bracket");
    const crates = new Map(data!.map((p) => [p.name, p]));
    const sells: Record<string, string[]> = { "Frutas Valdecierzo S.L.": ["Fruta"], "Hortalizas Riomolinar S.A.": ["Hortaliza", "Verdura"], "Secos y Legumbres Peñazafrán S.L.": ["Frutos Secos", "Otros"] };
    // Packaged goods are not on this invoice: they have no crates to weigh.
    const seen = new Set<string>();
    for (let size = 0; size < 6; size++) {
      const [invoice] = await scan(file(size));
      seen.add(invoice.supplier_name);
      expect(invoice.lines.length).toBeGreaterThanOrEqual(4);
      for (const line of invoice.lines) {
        const known = crates.get(line.normalized_product_name);
        if (known) expect([line.normalized_product_name, sells[invoice.supplier_name]]).toEqual([line.normalized_product_name, expect.arrayContaining([known.category_bracket])]);
        else expect([line.normalized_product_name, invoice.supplier_name]).toEqual(["Granada mollar", "Frutas Valdecierzo S.L."]); // the one product the catalogue does not have
        const crate = (line.total_weight_kg * 1000) / line.crates_bought;
        expect(crate).toBe(known?.default_crate_weight_grams ?? 6_000);
        expect(line.raw_product_name).toMatch(new RegExp(` ${String(crate / 1000).replace(".", ",")}KG$`));
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(sells));
  });

  it("has the supplier's next number of the year, also when several are read at once", async () => {
    await asManager();
    const first = await scan(file(0), file(3), file(6)); // the same supplier three times
    const second = await scan(file(9));
    const numbers = [...first, ...second].map((invoice) => invoice.invoice_number!);
    expect(first.map((invoice) => invoice.duplicate)).toEqual([false, false, false]);
    for (const number of numbers) expect(number).toMatch(/^20\d\d\/\d{3,4}$/);
    expect(new Set(numbers).size).toBe(4);
    const order = numbers.map((number) => Number(number.split("/")[1]));
    expect(order[3]).toBeGreaterThan(Math.max(...order.slice(0, 3)));
  });

  it("is a match for the crates of any photo, without opening it", async () => {
    await asManager();
    const { drafts } = await loadDraftWorkspace();
    const form = new FormData();
    form.append("photo", file(5));
    form.append("invoice_line_ids", JSON.stringify(drafts.map((d) => d.invoice_line_id)));
    const answer = await analyzeCratePhoto(new Request("http://demo.test/", { method: "POST", body: form }));
    expect(answer.status).toBe(200);
    const proposal = AnalyzeCratePhotoResponseSchema.parse(await answer.json());
    expect(drafts.map((d) => d.invoice_line_id)).toContain(proposal.matched_invoice_line_id);
    expect(proposal).toMatchObject({ photo_url: null, product_image_url: null });
    expect(proposal.detected_crate_count).toBeGreaterThan(0);
  });
});

describe("many photos at once", () => {
  it("are taken a few at a time, and the others hear that the demo is busy", async () => {
    await asManager();
    const send = async () => {
      const form = new FormData();
      form.append("files", new File([Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex")], "factura.jpg", { type: "image/jpeg" }));
      const answer = await parseInvoices(new Request("http://demo.test/", { method: "POST", body: form }));
      return { status: answer.status, body: await answer.json() };
    };
    const answers = await Promise.all(Array.from({ length: 20 }, send));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(4);
    for (const { status, body } of answers.filter((a) => a.status !== 200)) {
      expect([status, body]).toEqual([503, { error: { code: "DEMO_BUSY", message: expect.stringMatching(/demo está muy ocupada.*vuelve a intentarlo/) } }]);
    }
    expect((await send()).status).toBe(200); // as soon as those are answered
  });
});

describe("a visitor who goes on and on", () => {
  it("can scan and unload fifteen invoices, line by line, before the list is full", async () => {
    await asManager();
    const jpeg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
    for (let round = 0; round < 15; round++) {
      const form = new FormData();
      form.append("files", new File([Buffer.concat([jpeg, Buffer.from(`photo ${round}`)])], "factura.jpg", { type: "image/jpeg" }));
      const answer = await parseInvoices(new Request("http://demo.test/", { method: "POST", body: form }));
      expect([round, answer.status]).toEqual([round, 200]);
      const { invoices } = ParseInvoicesResponseSchema.parse(await answer.json());
      for (const line of invoices.flatMap((invoice) => invoice.lines)) {
        const unloaded = await confirmUnloading({ invoice_line_id: line.invoice_line_id, shop_id: 1, confirmed_crates: line.crates_bought, ai_detected_crates: null, photo_url: null, product_image_url: null });
        expect([round, unloaded.ok]).toEqual([round, true]);
      }
    }
  });
});

describe("the shop that all visitors share", () => {
  it("stays open whatever cookie a visitor sends", async () => {
    const shared = await demoShop(SECRET);
    const signed = (payload: string) => createHmac("sha256", SECRET).update(payload).digest("base64url").slice(0, 22) + payload;
    for (const cookie of ["rubbish", signed("c2lnbmVk"), signed(Buffer.alloc(3_000, 7).toString("base64url")), "x".repeat(7_600)]) {
      cookieJar.set(VISITOR_COOKIES[0], { value: cookie.slice(0, 3_800) });
      cookieJar.set(VISITOR_COOKIES[1], { value: cookie.slice(3_800) });
      expect((await loadShops(createDemoClient())).map((s) => s.name)).toEqual(["Tienda 1", "Tienda 2", "Tienda 3"]);
      expect(await demoShop(SECRET)).toBe(shared);
    }
  });

  it("is replaced when its database breaks, and the broken one is closed", async () => {
    const broken = await demoShop(SECRET);
    vi.spyOn(databaseOf(broken), "exec").mockRejectedValue(new Error("Postgres broke"));
    await expect(loadDraftWorkspace()).rejects.toThrow();
    const now = performance.now.bind(performance);
    vi.spyOn(performance, "now").mockImplementation(() => now() + 60_000); // a minute later
    expect((await loadDraftWorkspace()).drafts.length).toBeGreaterThan(0);
    expect(await demoShop(SECRET)).not.toBe(broken);
    vi.mocked(databaseOf(broken).exec).mockRestore();
    await vi.waitFor(() => expect(databaseOf(broken).closed).toBe(true), { timeout: 3_000 });
  });

  it("of yesterday is closed as soon as its last requests are answered", async () => {
    vi.useFakeTimers({ now: Date.parse("2027-03-10T12:00:00Z"), toFake: ["Date"] });
    try {
      startNewServer();
      const yesterday = await demoShop(SECRET);
      const onItsWay = loadShops(createDemoClient());
      vi.setSystemTime(Date.parse("2027-03-11T12:00:00Z"));
      const today = await demoShop(SECRET);
      expect([yesterday.day, today.day]).toEqual(["2027-03-10", "2027-03-11"]);
      expect(await onItsWay).toHaveLength(3);
      await vi.waitFor(() => expect(databaseOf(yesterday).closed).toBe(true), { timeout: 3_000 });
      expect(databaseOf(today).closed).toBe(false);
    } finally {
      vi.useRealTimers();
      startNewServer();
    }
  });
});

describe("a demo that is very busy", () => {
  /** Every text under a node. */
  const textOf = (node: unknown): string => (Array.isArray(node) ? node.map(textOf).join(" ") : typeof node === "string" ? node : elements(node).map((e) => Object.values(e.props).filter((v) => typeof v === "string").join(" ")).join(" "));

  it("says so on every way in, and asks to try again", async () => {
    await asManager();
    vi.spyOn(DemoShop.prototype, "request").mockImplementation(async () => ({ response: Response.json({ code: "DEMO_BUSY", message: "DEMO_BUSY" }, { status: 503 }), cookie: null }));
    const poll = await getInventory(new Request("http://demo.test/"));
    expect([poll.status, await poll.json()]).toEqual([503, { error: { code: "DEMO_BUSY", message: expect.stringMatching(/demo está muy ocupada.*vuelve a intentarlo/) } }]);
    expect(await approveTransfer({ transfer_id: crypto.randomUUID() })).toMatchObject({ ok: false, error: { code: "DEMO_BUSY", message: expect.stringContaining("muy ocupada") } });
    // A real shop goes on with the switches it knows. Here that could be another visitor's shop, or one without a scale.
    await expect(loadFeatureOverrides()).rejects.toMatchObject({ digest: "DEMO_BUSY" });
    // A page: Next passes only the digest of its error on to the screen.
    const failure = await loadDraftWorkspace().catch((err: unknown) => err);
    expect(failure).toMatchObject({ digest: "DEMO_BUSY" });
    const screen = { title: "No se ha podido cargar la descarga", message: "Los datos están guardados.", error: failure };
    expect(textOf(ErrorScreen(screen))).toMatch(/La demo está muy ocupada[\s\S]*The demo is very busy/);
    vi.stubEnv("PUBLIC_DEMO", "");
    expect(textOf(ErrorScreen(screen))).toContain("No se ha podido cargar la descarga");
  });
});
