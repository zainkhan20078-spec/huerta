import type { PGlite } from "@electric-sql/pglite";
import { closingDayAt } from "@/lib/closing/closing-day";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { POST as sale } from "@/app/api/pos/sales/route";
import { POST as preview } from "@/app/api/pos/cash-preview/route";
import { GET as poll } from "@/app/api/pos/inventory/route";
import { POST as event } from "@/app/api/pos/events/route";
import { DEVICE_COOKIE, signDeviceToken, verifyDeviceToken } from "@/lib/auth/device-token";
import { newTill } from "@/lib/auth/till-name";
import { getServiceClient } from "@/lib/supabase/server";
import { createProduct, createTestDb, rows, setTills, value } from "../sql/helpers";
import { supabaseOver } from "../support/pglite-supabase";
import { asOwner, asStaff, asTablet, cookieJar, resetRequest, TEST_AUTH_SECRET } from "../support/session";

/** Decision 98: a tablet's name is the server's. The routes with the real database, and tabs from before the update. */
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/supabase/server", async (original) => ({ ...(await original<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

let db: PGlite;
let apple: string;
beforeAll(async () => {
  db = await createTestDb();
  await setTills(db, [1, 2]);
  await db.exec("insert into public.feature_settings (key, shop_id, enabled, updated_by) values ('close_shop', 1, true, 't'), ('cash_count', 1, true, 't') on conflict do nothing");
  apple = await createProduct(db, { name: "Manzana" });
});
afterAll(() => db.close());
beforeEach(async () => {
  resetRequest();
  await db.exec("delete from public.till_names; delete from public.till_devices");
  vi.mocked(getServiceClient).mockReturnValue(supabaseOver(db));
  await asStaff(1);
});
afterEach(() => vi.unstubAllEnvs());

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const D = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const post = (route: (r: Request) => Promise<Response>, body: object) => route(new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
/** What a till's page sends, today's and yesterday's alike. The answer: under which name it was stored. */
const sells = async (device_id?: unknown) => {
  const sale_id = crypto.randomUUID();
  const res = await post(sale, { sale_id, shop_id: 1, payment_method: "cash", items: [{ product_id: apple, grams_sold: 1000, price_per_kg: 2 }], sold_at: ago(200), sent_at: ago(0), device_id });
  expect(res.status).toBe(200);
  return value<string>(db, "(select device_id from public.sales where id = $1)", [sale_id]);
};
const polls = async (device?: string, waiting = "") => {
  const res = await poll(new Request(`http://localhost/api/pos/inventory?v=2&shop=1${device === undefined ? "" : `&device=${device}`}&as_of=${encodeURIComponent(ago(0))}&waiting=${waiting}`));
  expect(res.status).toBe(200);
};
const known = async () => (await rows<{ n: string }>(db, "select device_id as n from public.till_devices order by 1")).map((r) => r.n);
const old = (name: string) => db.query("insert into public.till_devices (shop_id, device_id, seen_at) values (1, $1, now() - interval '9 hours')", [name]);
const inCookie = async () => verifyDeviceToken(cookieJar.get(DEVICE_COOKIE)?.value, TEST_AUTH_SECRET);

describe("a tablet in use when the update comes", () => {
  it("keeps its name, with what waited in its queue and whichever of its requests comes first; its cookie says it from then on", async () => {
    for (const first of [() => sells("pos-old"), () => polls("pos-old")]) {
      await db.exec("delete from public.till_names; delete from public.till_devices");
      await old("pos-old");
      await asTablet(undefined, D(1));
      await first();
      expect(await inCookie()).toMatchObject({ deviceId: D(1), scope: "staff", name: "pos-old" });
      expect(await sells("pos-old")).toBe("pos-old");
      await polls("pos-old");
      expect(await known()).toEqual(["pos-old"]);
    }
  });

  it("two requests at once, or an answer that is lost with its cookie: the same name", async () => {
    await old("pos-old");
    await asTablet(undefined, D(1));
    const before = cookieJar.get(DEVICE_COOKIE)!;
    expect(await Promise.all([sells("pos-old"), sells("pos-old"), sells("pos-old")])).toEqual(["pos-old", "pos-old", "pos-old"]);
    cookieJar.set(DEVICE_COOKIE, before);
    // Its storage is gone since, or it says another name: nothing changes any more.
    expect(await sells(undefined)).toBe("pos-old");
    cookieJar.set(DEVICE_COOKIE, before);
    expect(await sells("pos-other")).toBe("pos-old");
  });

  it("a request that says no name settles nothing: the next one that does gets it", async () => {
    await old("pos-old");
    await asTablet(undefined, D(1));
    expect(await sells(undefined)).toBe(`pos-${D(1)}`);
    expect((await inCookie())?.name).toBeUndefined();
    expect(await sells("pos-old")).toBe("pos-old");
  });

  it("a name that is no name never stops a sale", async () => {
    await asTablet(undefined, D(1));
    for (const odd of ["", "x".repeat(200), 7, null]) expect(await sells(odd)).toBe(`pos-${D(1)}`);
  });

  it("sells on where the cookie is gone and the session is not", async () => {
    const [one, two] = await Promise.all([sells("pos-old"), sells("pos-old")]);
    expect(one).toBe(two);
    expect(one).toMatch(/^pos-/);
    expect(await sells("pos-old")).toBe(one);
  });
});

describe("names in a request", () => {
  it("are ignored: a named browser speaks for no other tablet, in no route, and not for one that is made up", async () => {
    await old("silent");
    await asTablet(newTill(D(2)).name, D(2));
    await polls("silent", "2026-01-01");
    expect(await sells("silent")).toBe(`pos-${D(2)}`);
    const now = ago(0);
    const count = { event_id: crypto.randomUUID(), kind: "cash_count", shop_id: 1, day: closingDayAt(new Date()), occurred_at: now, sent_at: now, unsent_sales: 0, device_id: "silent", waiting: { as_of: now, days: [] }, payload: { opening_float: 0, card_total: 0, bizum_total: 0, float_left: 0, counted: 0, counted_at: now } };
    expect([(await post(preview, count)).status, (await post(event, count)).status]).toEqual([200, 200]);
    expect(await known()).toEqual([`pos-${D(2)}`, "silent"]);
    expect(await value(db, "(select extract(epoch from now() - seen_at) > 30000 from public.till_devices where device_id = 'silent')")).toBe(true);
    expect((await rows(db, "select 1 from public.till_events where device_id = 'silent'")).length).toBe(0);
  });

  it("one old name for one browser: who comes second with it gets one of his own, and a made-up one is nobody's", async () => {
    await old("pos-old");
    await asTablet(undefined, D(1));
    expect(await sells("pos-old")).toBe("pos-old");
    await asTablet(undefined, D(3));
    expect(await sells("pos-old")).toBe(`pos-${D(3)}`);
    await asTablet(undefined, D(4));
    expect(await sells("made-up")).toBe(`pos-${D(4)}`);
  });

  it("a cookie that somebody has written himself is none", async () => {
    await old("silent");
    const { token } = await signDeviceToken({ deviceId: D(5), scope: "staff", name: "silent" }, "another-secret-another-secret-another-0");
    cookieJar.set(DEVICE_COOKIE, { value: token });
    expect(await sells("silent")).not.toBe("silent");
    await asOwner();
    await asTablet("till-9");
    expect(await sells("silent")).toBe("till-9");
  });
});
