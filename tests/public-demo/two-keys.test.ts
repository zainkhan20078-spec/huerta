import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signDeviceToken, verifyDeviceToken } from "@/lib/auth/device-token";
import { signSessionToken, verifySessionToken } from "@/lib/auth/session-token";
import { describeNotification } from "@/lib/pos/transfer-client";
import { DEMO_PINS, DEMO_SUPPLIER_NAME, visitorNetwork } from "@/lib/public-demo/config";
import { approveTransfer, rejectTransfer } from "@/app/admin/actions";
import { undoUnloading } from "@/app/admin/unloading/actions";
import { DEVICE_COOKIE } from "@/lib/auth/device-token";
import { clientKey } from "@/lib/auth/pin-limiter";
import sharp from "sharp";
import { generateStructured } from "@/lib/ai/gemini";
import { CrateAnalysisSchema } from "@/lib/ai/crate-analysis";
import { resolveOwnerChannel } from "@/lib/bot";
import { asOwner, asStaff, cookieJar, requestHeaders, resetRequest, TEST_AUTH_SECRET } from "../support/session";
import { assertProductionEnv } from "@/lib/env";
import { assertDemoSale, assertDemoTransfer, demoConfirmUnloading, demoManualItem, demoPublish, limitDemoWrite } from "@/lib/public-demo/limits";
import { assertDemoStartup } from "@/lib/public-demo/startup";
import { MAX_TICKS_PER_VISIT, resetSimulationThrottle, runDemoCatchUp } from "@/lib/public-demo/simulate";
import { isPublicDemo, isPublicDemoForDisplay } from "@/lib/public-demo/state";

/**
 * The two keys of the public demo (PUBLIC_DEMO=1 and the marker of supabase/demo/setup.sql),
 * and that a real shop behaves as before.
 */

const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), getServiceClient: vi.fn() }));
vi.mock("@/lib/supabase/server", async (original) => ({
  ...(await original<typeof import("@/lib/supabase/server")>()),
  getServiceClient: db.getServiceClient,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());

const MISSING = { data: null, error: { code: "PGRST202", message: "function not found" } };
type Answers = Record<string, () => { data: unknown; error: unknown }>;
function answer(answers: Answers) {
  db.rpc.mockImplementation(async (fn: string) => answers[fn]?.() ?? MISSING);
}
const marked: Answers = { public_demo_marker: () => ({ data: true, error: null }) };
const called = () => db.rpc.mock.calls.map((c) => c[0] as string);

const now = () => new Date().toISOString();
const writes: Answers = { ...marked, public_demo_allow_write: () => ({ data: "ok", error: null }) };
const ITEM = { product_id: "b1000000-0000-4000-8000-000000000001", grams_sold: 500, price_per_kg: 999 };
const UNLOADING = {
  invoice_line_id: ITEM.product_id,
  shop_id: 1 as const,
  confirmed_crates: 1,
  ai_detected_crates: null,
  photo_url: "unloading-photos/x.jpg",
  product_image_url: "https://example.test/x.webp",
};

beforeEach(() => {
  vi.resetAllMocks();
  db.getServiceClient.mockReturnValue({ rpc: db.rpc, from: db.from });
  resetSimulationThrottle();
  resetRequest();
  requestHeaders.set("x-forwarded-for", "203.0.113.7");
  vi.stubEnv("PUBLIC_DEMO", "");
  vi.stubEnv("OWNER_PIN", "1111");
  vi.stubEnv("STAFF_PIN", "2222");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("flag off (a real shop)", () => {
  it.each(["", "0", "true", "yes"])("PUBLIC_DEMO=%j never touches the database", async (flag) => {
    vi.stubEnv("PUBLIC_DEMO", flag);
    expect(await isPublicDemo()).toBe(false);
    expect(await isPublicDemoForDisplay()).toBe(false);
    await limitDemoWrite();
    await runDemoCatchUp();
    expect(await assertDemoSale([ITEM], "2000-01-01T00:00:00Z")).toBe(false);
    expect(await assertDemoTransfer(1000, 1)).toBe(false);
    expect(await demoConfirmUnloading(UNLOADING)).toBe(UNLOADING);
    await demoPublish([{ invoice_line_id: ITEM.product_id, markup_percent: 1, final_retail_price_per_kg: 999, is_promo: false }]);
    const manual = { product_name: "Cualquier cosa" } as Parameters<typeof demoManualItem>[0];
    expect(await demoManualItem(manual)).toBe(manual);
    expect(db.getServiceClient).not.toHaveBeenCalled();
  });
});

describe("flag set on a database without the marker", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    answer({});
  });

  it("is not a demo: nothing is simulated, limited or altered", async () => {
    expect(await isPublicDemo()).toBe(false);
    await runDemoCatchUp();
    await limitDemoWrite();
    expect(await assertDemoSale([ITEM], now())).toBe(false);
    expect(await demoConfirmUnloading(UNLOADING)).toBe(UNLOADING);
    expect(new Set(called())).toEqual(new Set(["public_demo_marker"]));
    expect(db.from).not.toHaveBeenCalled();
  });

  it("keeps the bot channel and starts despite real credentials", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:fake");
    vi.stubEnv("TELEGRAM_OWNER_CHAT_ID", "1");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "s".repeat(20));
    expect(await resolveOwnerChannel()).toMatchObject({ provider: "telegram" });
    await expect(assertDemoStartup()).resolves.toBeUndefined();
  });

  it("does not answer AI requests with canned results", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const request = { label: "t", parts: [], jsonSchema: {}, zodSchema: CrateAnalysisSchema, systemInstruction: "" };
    await expect(generateStructured(request as never)).rejects.toMatchObject({ code: "AI_NOT_CONFIGURED" });
  });
});

describe("a database that cannot say", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    answer({ public_demo_marker: () => ({ data: null, error: { code: "57014", message: "timeout" } }) });
  });

  it("fails writes, shows nothing and simulates nothing", async () => {
    await expect(isPublicDemo()).rejects.toMatchObject({ name: "DbError" });
    await expect(limitDemoWrite()).rejects.toMatchObject({ name: "DbError" });
    expect(await isPublicDemoForDisplay()).toBe(false);
    await runDemoCatchUp();
    expect(called()).not.toContain("public_demo_tick");
  });
});

describe("both keys", () => {
  beforeEach(() => vi.stubEnv("PUBLIC_DEMO", "1"));

  it("answers AI requests with canned results even when a Gemini key is set", async () => {
    answer(marked);
    vi.stubEnv("GEMINI_API_KEY", "not-a-real-key");
    const parts = [{ inlineData: { mimeType: "image/jpeg", data: "AAAA" } }, { text: '\n[{"id":"l1","product":"Uva Blanca","brand":null,"remaining_crates":3}]' }];
    const request = { label: "t", parts, jsonSchema: {}, zodSchema: CrateAnalysisSchema, systemInstruction: "" };
    await expect(generateStructured(request as never)).resolves.toMatchObject({ matched_invoice_line_id: "l1" });
  });

  it("limits writes by a hash of the network, whatever device cookie is sent, and refuses with 429", async () => {
    answer({ ...marked, public_demo_allow_write: () => ({ data: "rate", error: null }) });
    const { token } = await signDeviceToken({ deviceId: "6f1c2b8e-4d3a-4f5e-9a7b-1c2d3e4f5a6b", scope: "owner" }, TEST_AUTH_SECRET);
    cookieJar.set(DEVICE_COOKIE, { value: token });
    await expect(limitDemoWrite()).rejects.toMatchObject({ status: 429, code: "DEMO_RATE_LIMITED" });
    const args = db.rpc.mock.calls.find((c) => c[0] === "public_demo_allow_write")![1] as { p_client_key: string };
    expect(args.p_client_key).toBe(await clientKey(TEST_AUTH_SECRET, null, visitorNetwork));
  });

  it("keys the limit on the client's IP", async () => {
    answer(writes);
    await limitDemoWrite();
    requestHeaders.set("x-forwarded-for", "198.51.100.9");
    await limitDemoWrite();
    const keys = db.rpc.mock.calls.filter((c) => c[0] === "public_demo_allow_write").map((c) => (c[1] as { p_client_key: string }).p_client_key);
    expect(new Set(keys).size).toBe(2);
  });

  it("says politely when the database is full or a shop has too many requests", async () => {
    answer({ ...marked, public_demo_allow_write: () => ({ data: "full", error: null }) });
    await expect(limitDemoWrite()).rejects.toMatchObject({ status: 429, message: expect.stringContaining("llena") });
    answer({ ...marked, public_demo_allow_write: () => ({ data: "transfers", error: null }) });
    await expect(assertDemoTransfer(2, 3)).rejects.toMatchObject({ status: 422, message: expect.stringContaining("pendientes") });
    expect(db.rpc).toHaveBeenLastCalledWith("public_demo_allow_write", expect.objectContaining({ p_transfer_to: 3 }));
  });

  it("caps a sale's lines, weight and age", async () => {
    answer(writes);
    const item = { ...ITEM, price_per_kg: 2 };
    const refused = (items: (typeof item)[], soldAt = now()) => expect(assertDemoSale(items, soldAt)).rejects.toMatchObject({ code: "DEMO_LIMIT" });
    await refused(Array.from({ length: 16 }, () => ({ ...item, grams_sold: 100 })));
    await refused([{ ...item, grams_sold: 15_001 }]);
    await refused(Array.from({ length: 3 }, () => ({ ...item, grams_sold: 15_000 })));
    await refused([item], new Date(Date.now() - 25 * 3_600_000).toISOString());
    expect(await assertDemoSale([item], new Date(Date.now() - 23 * 3_600_000).toISOString())).toBe(true);
  });

  it("closes the bot channel even with real credentials, and refuses to start with them", async () => {
    answer(marked);
    for (const name of ["GEMINI_API_KEY", "TELEGRAM_BOT_TOKEN", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"]) vi.stubEnv(name, "");
    await expect(assertDemoStartup()).resolves.toBeUndefined();
    for (const name of ["GEMINI_API_KEY", "TELEGRAM_BOT_TOKEN", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"]) {
      vi.stubEnv(name, "real-looking-value");
      await expect(assertDemoStartup()).rejects.toThrow(name);
      vi.stubEnv(name, "");
    }
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:fake");
    vi.stubEnv("TELEGRAM_OWNER_CHAT_ID", "1");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "s".repeat(20));
    expect(await resolveOwnerChannel()).toBeNull();
  });

  it("refuses silly prices and drops visitor images", async () => {
    answer(writes);
    await expect(assertDemoSale([ITEM], now())).rejects.toMatchObject({ code: "DEMO_LIMIT" });
    await expect(demoPublish([{ invoice_line_id: ITEM.product_id, markup_percent: 1, final_retail_price_per_kg: 0, is_promo: false }])).rejects.toMatchObject({ code: "DEMO_LIMIT" });
    expect(await assertDemoSale([{ ...ITEM, price_per_kg: 2 }], now())).toBe(true);
    expect(await demoConfirmUnloading(UNLOADING)).toMatchObject({ photo_url: null, product_image_url: null });
  });

  it("only lets a manual item name a product that exists", async () => {
    answer(writes);
    db.from.mockImplementation((table: string) => ({
      select: async () => ({
        data: table === "products" ? [{ name: "Naranja", category_bracket: "Fruta", default_crate_weight_grams: 15000 }] : [{ name: "Frutas Demo del Ebro S.L." }],
        error: null,
      }),
    }));
    const base = {
      product_name: "  naranja ",
      category_bracket: "Otros" as const,
      cost_per_kg: 1,
      total_weight_kg: 10,
      crate_weight_kg: null,
      crates_by_shop: { "1": 1, "2": 0, "3": 0 },
      markup_percent: 35,
      final_retail_price_per_kg: 2,
      is_promo: false,
      supplier_name: "texto de un visitante",
    };
    expect(await demoManualItem(base)).toMatchObject({ product_name: "Naranja", category_bracket: "Fruta", crate_weight_kg: 15, supplier_name: DEMO_SUPPLIER_NAME });
    await expect(demoManualItem({ ...base, product_name: "Algo ofensivo" })).rejects.toMatchObject({ code: "DEMO_LIMIT" });
    await expect(demoManualItem({ ...base, cost_per_kg: 999.9999 })).rejects.toMatchObject({ code: "DEMO_LIMIT", message: expect.stringContaining("coste") });
    await expect(demoManualItem({ ...base, cost_per_kg: 2.01 })).rejects.toMatchObject({ code: "DEMO_LIMIT" });
    await expect(demoManualItem({ ...base, cost_per_kg: 2 })).resolves.toMatchObject({ cost_per_kg: 2 });
    await expect(demoManualItem({ ...base, final_retail_price_per_kg: 0 })).rejects.toMatchObject({ code: "DEMO_LIMIT" });
    await expect(demoManualItem({ ...base, total_weight_kg: 1, crates_by_shop: { "1": 20, "2": 0, "3": 0 } })).rejects.toMatchObject({ code: "DEMO_LIMIT" });
    await expect(demoManualItem({ ...base, total_weight_kg: 100_000 })).rejects.toMatchObject({ code: "DEMO_LIMIT" });
    await expect(demoManualItem({ ...base, crates_by_shop: { "1": 101, "2": 0, "3": 0 } })).rejects.toMatchObject({ code: "DEMO_LIMIT" });
  });

  it("simulates until caught up, bounded per visit, and not again right away", async () => {
    let behind = 3;
    answer({ ...marked, public_demo_tick: () => ({ data: { status: "ok", caught_up: --behind <= 0 }, error: null }) });
    let now = 1_000_000;
    await runDemoCatchUp(() => now);
    expect(called().filter((c) => c === "public_demo_tick")).toHaveLength(3);
    now += 1_000;
    await runDemoCatchUp(() => now);
    expect(called().filter((c) => c === "public_demo_tick")).toHaveLength(3);

    db.rpc.mockClear();
    behind = 1_000;
    now += 60_000;
    await runDemoCatchUp(() => now);
    // A week needs about 13 ticks.
    expect(called().filter((c) => c === "public_demo_tick")).toHaveLength(20);
    expect(MAX_TICKS_PER_VISIT).toBe(20);

    // Still behind: the next visit carries on at once.
    db.rpc.mockClear();
    now += 1_000;
    await runDemoCatchUp(() => now);
    expect(called()).toContain("public_demo_tick");
  });

  it("stops at its time budget", async () => {
    let now = 1_000_000;
    answer({
      ...marked,
      public_demo_tick: () => {
        now += 6_000;
        return { data: { status: "ok", caught_up: false }, error: null };
      },
    });
    await runDemoCatchUp(() => now);
    expect(called().filter((c) => c === "public_demo_tick")).toHaveLength(3);
  });

  it("swallows a simulation failure", async () => {
    answer({ ...marked, public_demo_tick: () => ({ data: null, error: { code: "P0001", message: "boom" } }) });
    await expect(runDemoCatchUp()).resolves.toBeUndefined();
  });
});

describe("production environment check", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://demo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.stubEnv("CRON_SECRET", "c".repeat(32));
    for (const name of ["GEMINI_API_KEY", "TELEGRAM_BOT_TOKEN", "SUPABASE_JWT_SECRET", "INTERNAL_API_SECRET", "BOT_PROVIDER"]) vi.stubEnv(name, "");
  });

  it("still demands the bot and Gemini secrets of a real shop", () => {
    expect(() => assertProductionEnv()).toThrow(/GEMINI_API_KEY[\s\S]*TELEGRAM_BOT_TOKEN/);
  });

  it.each(["true", "yes", "no", "OFF", " 1", "1 ", "01", " "])("refuses to start with PUBLIC_DEMO=%j, naming only that variable", (flag) => {
    vi.stubEnv("PUBLIC_DEMO", flag);
    expect(() => assertProductionEnv()).toThrow(/PUBLIC_DEMO: must be exactly 1/);
    expect(() => assertProductionEnv()).not.toThrow(/OWNER_PIN|STAFF_PIN|GEMINI|TELEGRAM|TWILIO|CRON_SECRET/);
  });

  it.each(["", "0", "false", "off"])("treats PUBLIC_DEMO=%j as a real shop", (flag) => {
    vi.stubEnv("PUBLIC_DEMO", flag);
    expect(() => assertProductionEnv()).toThrow(/GEMINI_API_KEY/);
    expect(() => assertProductionEnv()).not.toThrow(/PUBLIC_DEMO/);
  });

  it("does not demand them of the public demo", () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(() => assertProductionEnv()).not.toThrow();
  });
});

describe("demo cookies and PINs", () => {
  const SECRET = "the-same-secret-on-both-deployments-000000";

  it("never works on the real shop, even with the same AUTH_SECRET", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    const session = (await signSessionToken({ role: "owner" }, SECRET)).token;
    const device = (await signDeviceToken({ deviceId: "6f1c2b8e-4d3a-4f5e-9a7b-1c2d3e4f5a6b", scope: "owner" }, SECRET)).token;
    expect(await verifySessionToken(session, SECRET)).toMatchObject({ role: "owner" });
    expect(await verifyDeviceToken(device, SECRET)).toMatchObject({ scope: "owner" });
    vi.stubEnv("PUBLIC_DEMO", "");
    expect(await verifySessionToken(session, SECRET)).toBeNull();
    expect(await verifyDeviceToken(device, SECRET)).toBeNull();
  });

  const attempt: Answers = { begin_pin_attempt: () => ({ data: { attempt_id: 1, locked: null }, error: null }), mark_pin_attempt_succeeded: () => ({ data: null, error: null }) };
  const login = async (pin: string) => (await import("@/app/login/actions")).loginWithPin({ pin, next: null });

  it("opens the demo with the fixed PINs only, not with the environment's", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    answer({ ...marked, ...attempt });
    expect(await login("1111")).toMatchObject({ ok: false, error: { code: "WRONG_PIN" } });
    expect(await login(DEMO_PINS.ownerPin)).toMatchObject({ ok: true });
  });

  it("does not accept the published PINs without the database marker", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    answer(attempt);
    expect(await login(DEMO_PINS.ownerPin)).toMatchObject({ ok: false, error: { code: "WRONG_PIN" } });
    expect(await login("1111")).toMatchObject({ ok: true });
  });
});

describe("till routes", () => {
  const sale = {
    sale_id: "c1000000-0000-4000-8000-000000000001",
    shop_id: 1,
    payment_method: "cash",
    sold_at: new Date().toISOString(),
    device_id: "pos-from-the-client",
    items: [{ product_id: ITEM.product_id, grams_sold: 500, price_per_kg: 2 }],
  };
  const recorded = { data: { sale_id: sale.sale_id, total_amount: 1, duplicate: false }, error: null };
  const post = (path: string, body: unknown) => new Request(`http://localhost${path}`, { method: "POST", body: JSON.stringify(body) });

  async function deviceSent(answers: Answers) {
    answer({ ...answers, record_sale: () => recorded });
    await asStaff(1);
    const { POST } = await import("@/app/api/pos/sales/route");
    expect((await POST(post("/api/pos/sales", sale))).status).toBe(200);
    return (db.rpc.mock.calls.find((c) => c[0] === "record_sale")![1] as { p_device_id: string }).p_device_id;
  }

  it("records every demo sale under the demo till, whatever the client says", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(await deviceSent(writes)).toBe("public-demo-till");
  });

  it("keeps the till's own device id for a real shop", async () => {
    expect(await deviceSent({})).toBe("pos-from-the-client");
  });

  it("tells a demo visitor that no alert is sent, and sends none", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    const transfer = {
      id: sale.sale_id, from_shop_id: 2, to_shop_id: 1, product_id: ITEM.product_id, crates_requested: 1,
      grams_amount: 1000, status: "pending", requested_at: sale.sold_at, resolved_at: null, resolution_note: null, requested_by: "Caja",
    };
    answer({ ...writes, request_stock_transfer: () => ({ data: { transfer, duplicate: false }, error: null }) });
    await asStaff(1);
    const { POST } = await import("@/app/api/pos/transfers/route");
    const response = await POST(post("/api/pos/transfers", { from_shop_id: 2, to_shop_id: 1, product_id: ITEM.product_id, crates_requested: 1 }));
    const { notification } = await response.json();
    expect(notification).toEqual({ delivered: false, channel: "none", error: "PUBLIC_DEMO" });
    expect(describeNotification(notification)).toContain("En la demo no se envía ningún aviso");
    expect(describeNotification({ delivered: false, channel: "none", error: "NOT_CONFIGURED" })).toContain("llámale");
    // Only the switch is read: an alert would load the transfer first.
    expect(db.from.mock.calls).toEqual([["feature_settings"]]);
  });
});

describe("docs/PUBLIC_DEMO.md", () => {
  it("lists exactly the variables the demo needs to start", async () => {
    const listed = [...readFileSync("docs/PUBLIC_DEMO.md", "utf8").matchAll(/^\| `([A-Z][A-Z_]+)` \|/gm)].map((m) => m[1]);
    expect(listed).toEqual(["PUBLIC_DEMO", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "AUTH_SECRET", "CRON_SECRET"]);
    const value = (name: string) => (name === "PUBLIC_DEMO" ? "1" : name.endsWith("URL") ? "https://demo.supabase.co" : "x".repeat(40));
    const env = readFileSync("src/lib/env.ts", "utf8");
    const all = [...env.matchAll(/process\.env\.([A-Z_]+)/g)].map((m) => m[1]).filter((n) => n !== "NODE_ENV");
    const start = async (names: string[]) => {
      for (const name of [...all, "PUBLIC_DEMO", "OWNER_PIN", "STAFF_PIN", "AUTH_SECRET"]) vi.stubEnv(name, "");
      for (const name of names) vi.stubEnv(name, value(name));
      answer(marked);
      assertProductionEnv();
      await assertDemoStartup();
    };
    await expect(start(listed)).resolves.toBeUndefined();
    // And none of them is superfluous.
    for (const name of listed.filter((n) => n !== "PUBLIC_DEMO")) await expect(start(listed.filter((n) => n !== name))).rejects.toThrow(name);
  });
});

describe("visitor writes without a limit test of their own", () => {
  const id = ITEM.product_id;
  const spent: Answers = { ...marked, public_demo_allow_write: () => ({ data: "rate", error: null }) };
  const request = (path: string, body: BodyInit) => new Request(`http://localhost${path}`, { method: "POST", body });

  beforeEach(async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    answer(spent);
    await asOwner();
  });

  it.each([
    ["approve", () => approveTransfer({ transfer_id: id })],
    ["reject", () => rejectTransfer({ transfer_id: id })],
    ["undo", () => undoUnloading({ unloading_event_id: id })],
  ])("limits %s", async (_name, run) => {
    expect(await run()).toMatchObject({ ok: false, error: { code: "DEMO_RATE_LIMITED" } });
    expect(called().filter((c) => !c.startsWith("public_demo"))).toEqual([]);
  });

  it.each(["parse-invoices", "analyze-crate-photo"])("limits the %s route before reading the upload", async (name) => {
    const { POST } = (await import(`@/app/api/ai/${name}/route`)) as { POST: (r: Request) => Promise<Response> };
    expect((await POST(request(`/api/ai/${name}`, "not a form"))).status).toBe(429);
  });

  it("limits a merma to 15 kg and signs it instead of storing the visitor's note", async () => {
    const { POST } = await import("@/app/api/pos/spoilage/route");
    const merma = (grams: number) =>
      POST(request("/api/pos/spoilage", JSON.stringify({ event_id: id, shop_id: 1, product_id: id, grams, note: "texto de un visitante" })));
    answer({ ...writes, record_spoilage: () => ({ data: { ledger_id: 1, duplicate: false, remaining_grams: 0 }, error: null }) });
    expect((await merma(15_001)).status).toBe(422);
    expect(called()).not.toContain("record_spoilage");
    expect((await merma(15_000)).status).toBe(201);
    expect(db.rpc.mock.calls.find((c) => c[0] === "record_spoilage")![1]).toMatchObject({ p_note: "Demo: merma de visitante" });
  });
});

describe("what the demo switches off and on", () => {
  it.each(["nightly-report", "morning-forecast"])("skips the %s cron", async (job) => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    answer(marked);
    const { GET } = (await import(`@/app/api/cron/${job}/route`)) as { GET: (r: Request) => Promise<Response> };
    const response = await GET(new Request(`http://localhost/api/cron/${job}`));
    expect(await response.json()).toEqual({ sent: false, skipped: "PUBLIC_DEMO" });
  });

  it("says why the demo is closed today, and only in the demo", async () => {
    const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: async () => ({ data: [{ event_name: "Año Nuevo" }], error: null }) };
    db.from.mockReturnValue(chain);
    const { demoClosure } = await import("@/lib/public-demo/closed-day");
    expect(await demoClosure("2027-01-01")).toBeNull();
    vi.stubEnv("PUBLIC_DEMO", "1");
    answer(marked);
    expect(await demoClosure("2027-01-01")).toBe("Año Nuevo");
  });

  it("closes the bot webhook, even to a correct secret", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:t");
    vi.stubEnv("TELEGRAM_OWNER_CHAT_ID", "1");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "s".repeat(20));
    answer(marked);
    const { POST } = await import("@/app/api/webhooks/bot/route");
    const request = new Request("http://localhost/api/webhooks/bot", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "s".repeat(20) },
      body: "{}",
    });
    expect((await POST(request)).status).toBe(401);
  });

  it("offers each door's demo PIN on the PIN screen with both keys only", async () => {
    const { default: LoginPage } = await import("@/app/login/page");
    const shown = async (next?: string) => JSON.stringify(await LoginPage({ searchParams: Promise.resolve({ next }) }));
    db.from.mockReturnValue({ select: () => ({ order: async () => ({ data: [], error: null }) }) });
    vi.stubEnv("PUBLIC_DEMO", "1");
    answer({});
    expect(await shown()).not.toContain(DEMO_PINS.ownerPin);
    expect(await shown("/pos/1")).not.toContain(DEMO_PINS.staffPin);
    answer(marked);
    expect(await shown()).toContain(`"demoPin":"${DEMO_PINS.ownerPin}"`);
    expect(await shown("/pos/1")).toContain(`"demoPin":"${DEMO_PINS.staffPin}"`);
    expect(await shown()).not.toContain("1111");
  });
});

// Last: it resets the module registry.
describe("call sites", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIC_DEMO", "1");
  });

  it("logs in without the global lockout, limited by IP", async () => {
    answer({ ...marked, begin_pin_attempt: () => ({ data: { attempt_id: null, locked: "client" }, error: null }) });
    const { loginWithPin } = await import("@/app/login/actions");
    const { token } = await signDeviceToken({ deviceId: "6f1c2b8e-4d3a-4f5e-9a7b-1c2d3e4f5a6b", scope: "staff" }, TEST_AUTH_SECRET);
    cookieJar.set(DEVICE_COOKIE, { value: token });
    await loginWithPin({ pin: "0000", next: null });
    expect(db.rpc).toHaveBeenCalledWith("begin_pin_attempt", { p_trusted: true, p_client_key: await clientKey(TEST_AUTH_SECRET, null, visitorNetwork) });
  });

  it("stores no scan and no crate photo, and proposes no product image", async () => {
    const line = "a1000000-0000-4000-8000-000000000009";
    const upload = vi.fn();
    answer(marked);
    // What the demo's canned scan reads: its own prices and suppliers.
    db.from.mockImplementation((table: string) => {
      const data = table === "suppliers" ? [{ name: "Proveedor Inventado", tax_id: "B00000011" }] : [{ name: "Uva Blanca", current_retail_price_per_kg: 3.25, default_crate_weight_grams: 5000 }];
      const result = Promise.resolve({ data, error: null });
      return { select: () => Object.assign(result, { order: () => result }) };
    });
    db.getServiceClient.mockReturnValue({ rpc: db.rpc, from: db.from, storage: { from: () => ({ upload }) } });
    vi.doMock("@/lib/ai/repository", () => ({
      loadExistingProductNames: async () => ["Uva Blanca"],
      ingestParsedInvoice: async (_db: unknown, payload: { lines: unknown[] }) => ({
        invoice_id: line,
        duplicate: false,
        lines: payload.lines.map(() => ({ invoice_line_id: line, product_id: line, product_name: "Uva Blanca", needs_review: false })),
      }),
      loadDraftCandidates: async () => [
        { invoice_line_id: line, product_id: line, product_name: "Uva Blanca", brand_name: null, category_bracket: "Fruta", raw_product_name: "UVA BLANCA", crates_bought: 5, crates_unloaded: 0, remaining_unallocated_crates: 5, created_at: now() },
      ],
    }));
    vi.resetModules();
    const { parseInvoiceFiles } = await import("@/lib/ai/parse-invoices");
    const { analyzeCratePhoto } = await import("@/lib/ai/analyze-crate-photo");
    // A real photo, so that only the demo check keeps it from being cropped and uploaded.
    const photoBytes = await sharp({ create: { width: 800, height: 800, channels: 3, background: "#c60" } }).jpeg().toBuffer();
    const jpeg = () => new File([new Uint8Array(photoBytes)], "a.jpg", { type: "image/jpeg" });
    const deadlineAt = Date.now() + 30_000;

    const parsed = await parseInvoiceFiles([jpeg()], { deadlineAt });
    // Invented here: supplier and cost come from the demo's catalogue, not from the local fixtures.
    expect(parsed.invoices[0]).toMatchObject({ supplier_name: "Proveedor Inventado" });
    for (const l of parsed.invoices[0].lines) expect([1.93, 2.43]).toContain(l.cost_per_kg);
    const photo = await analyzeCratePhoto(jpeg(), null, { deadlineAt });
    expect(photo).toMatchObject({ photo_url: null, product_image_url: null });
    expect(upload).not.toHaveBeenCalled();
    vi.doUnmock("@/lib/ai/repository");
  });
});
