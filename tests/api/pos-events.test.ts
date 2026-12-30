import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/pos/events/route";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase, type FakeResult, type RpcCall } from "../support/fake-supabase";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session-token";
import { asOwner, asStaff, asTablet, cookieJar, resetRequest, TEST_AUTH_SECRET } from "../support/session";

const later = vi.hoisted(() => ({ work: [] as (() => Promise<void>)[], told: [] as unknown[] }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (work: () => Promise<void>) => void later.work.push(work) }));
vi.mock("@/lib/reports/night-cron", () => ({ nightAfterClosing: async (...args: unknown[]) => void later.told.push(args) }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

const ID = "44444444-4444-4444-8444-444444444444";
const PRODUCT = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-12-28T11:30:00.000Z"; // 12:30 in Madrid
const wasteAt = (madrid: string, more: object = {}) => ({
  event_id: ID,
  shop_id: 1,
  day: "2026-12-28",
  occurred_at: `2026-12-28T${madrid}:00.000+01:00`,
  device_id: "pos-1",
  kind: "waste",
  payload: { product_id: PRODUCT, grams: 350, entry: "typed" },
  sent_at: NOW,
  unsent_sales: 0,
  ...more,
});

/** When "Merma" went off in Shop 1. */
let wasteOffSince: string | null;
let answer: (call: RpcCall) => FakeResult;
let fake: ReturnType<typeof createFakeSupabase>;

const post = (body: unknown) => POST(new Request("http://localhost/api/pos/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const submitted = () => fake.rpcCalls.filter((c) => c.fn === "submit_till_event").map((c) => (c.args as { p_event: unknown }).p_event);

beforeEach(async () => {
  resetRequest();
  await asTablet("till-7");
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  wasteOffSince = null;
  answer = () => ({ data: { event_id: ID, duplicate: false, result: { ledger_id: 9001, duplicate: false, remaining_grams: 8_750 } }, error: null });
  const switches = () => ([{ key: "cash_count", shop_id: 1, enabled: true }, ...(wasteOffSince === null ? [] : [{ key: "waste", shop_id: 1, enabled: false }])]);
  fake = createFakeSupabase({
    query: () => ({ data: switches(), error: null }),
    rpc: (call) => {
      if (call.fn === "submit_till_event") return answer(call);
      const changes = wasteOffSince === null ? [] : [{ id: 1, key: "waste", shop_id: 1, old_enabled: true, new_enabled: false, changed_by: "owner", changed_from: null, changed_at: wasteOffSince }];
      return { data: { revision: 1, overrides: switches(), changes }, error: null };
    },
  });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("POST /api/pos/events", () => {
  it("looks at the night's message after every answer to a closing, a repeated one too, and after nothing else", async () => {
    await asStaff(1);
    later.work.length = later.told.length = 0;
    const finish = wasteAt("12:20", { kind: "day_finish", payload: {} });
    expect((await post(finish)).status).toBe(200);
    answer = () => ({ data: { event_id: ID, duplicate: true, result: { first: true } }, error: null });
    expect((await post(finish)).status).toBe(200);
    expect((await post(wasteAt("12:20"))).status).toBe(200);
    answer = () => ({ data: null, error: { message: "ENTRY_DAY_NOT_ALLOWED", code: "P0001" } });
    expect((await post(finish)).status).toBe(422);
    // Not before the answer.
    expect(later.told).toEqual([]);
    for (const work of later.work) await work();
    expect(later.told).toEqual([[1, "2026-12-28"], [1, "2026-12-28"]]);
  });

  it("401 without a session, before anything is read", async () => {
    expect((await post("{not json")).status).toBe(401);
    expect(fake.rpcCalls).toEqual([]);
  });

  it("stores the entry as the tablet wrote it, and says who asks from the session and which tablet from its cookie, whatever the body claims", async () => {
    await asStaff(1);
    const res = await post(wasteAt("12:20", { actor: "owner" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ event_id: ID, duplicate: false, result: { ledger_id: 9001, duplicate: false, remaining_grams: 8_750 } });
    expect(submitted()).toEqual([{ ...wasteAt("12:20"), device_id: "till-7", actor: "staff" }]);
    await asOwner();
    await post(wasteAt("12:20", { shop_id: 3 }));
    expect(submitted()[1]).toMatchObject({ shop_id: 3, actor: "owner" });
  });

  it("an answer about the other tablet is the owner's only if it was given in this very session of his: in doubt it is the shop's", async () => {
    const said = (others_at: string, more: object = {}) => ({
      ...wasteAt("12:20"), occurred_at: others_at, kind: "cash_count",
      payload: { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted: 100, counted_at: "2026-12-28T11:19:00.000Z", others_used: true, others_at, ...more },
    });
    const sid = async () => (await verifySessionToken(cookieJar.get(SESSION_COOKIE)!.value, TEST_AUTH_SECRET))!.sid;
    const actors = () => submitted().map((e) => (e as { actor: string }).actor);
    await asStaff(1);
    // The shop's session is no proof of anything.
    await post({ ...said(NOW, { answered_in: await sid() }), actor: "owner" });
    await asOwner();
    const before = await sid();
    await asOwner();
    // Tapped before he logged in, with the clock right, or ahead and put right since: no hour tells.
    await post(said("2026-12-28T11:29:00.000Z"));
    await post(said("2026-12-28T11:31:00.000Z"));
    await post(said(NOW));
    await post(said(NOW, { answered_in: before }));
    await post(said(NOW, { answered_in: await sid() }));
    // Without an answer the entry is his, whenever it was made.
    await post(said("2026-12-28T11:20:00.000Z", { others_used: undefined, others_at: undefined }));
    expect(actors()).toEqual(["staff", "staff", "staff", "staff", "staff", "owner", "owner"]);
  });

  it("takes an entry without sent_at as it stands: a tablet leaves it out where its times are right and its clock may not be", async () => {
    await asStaff(1);
    expect((await post(wasteAt("12:20", { sent_at: undefined }))).status).toBe(200);
    expect(submitted()).toMatchObject([{ occurred_at: wasteAt("12:20").occurred_at }]);
  });

  it("403 for another shop, 400 for what is no entry", async () => {
    await asStaff(1);
    expect((await post(wasteAt("12:20", { shop_id: 3 }))).status).toBe(403);
    for (const wrong of [{ kind: "party" }, { unsent_sales: -1 }, { payload: { product_id: PRODUCT, grams: 1, units: 1, entry: "typed" } }]) {
      const res = await post(wasteAt("12:20", wrong));
      expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([400, "VALIDATION_ERROR"]);
    }
    expect(submitted()).toEqual([]);
  });

  it("«Merma» off since 12:00: what was made at 11:00 is taken, what was made at 12:10 is not", async () => {
    await asStaff(1);
    wasteOffSince = "2026-12-28T11:00:00.000Z";
    expect((await post(wasteAt("11:00"))).status).toBe(200);
    const res = await post(wasteAt("12:10"));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "FEATURE_OFF" } });
    // Made at 11:00 on a tablet three hours ahead.
    const ahead = await post(wasteAt("14:00", { sent_at: "2026-12-28T14:30:00.000Z" }));
    expect(ahead.status).toBe(200);
  });

  it("hands on what only a person can answer, with its data", async () => {
    await asStaff(1);
    answer = () => ({ data: null, error: { code: "P0001", message: "ANSWER_NEEDED", details: JSON.stringify({ question: "replace", data: { takings: 592.4 } }) } as never });
    const res = await post(wasteAt("12:20"));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "ANSWER_NEEDED", details: { question: "replace", data: { takings: 592.4 } } } });
  });

  it("503 while the database does not know this sort of entry: the tablet keeps it", async () => {
    await asStaff(1);
    answer = () => ({ data: null, error: { code: "P0001", message: "UNKNOWN_EVENT" } });
    expect((await post(wasteAt("12:20"))).status).toBe(503);
    answer = () => ({ data: null, error: { code: "PGRST202", message: "no function" } });
    expect((await post(wasteAt("12:20"))).status).toBe(503);
  });
});
