import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as preview } from "@/app/api/pos/cash-preview/route";
import { POST as events } from "@/app/api/pos/events/route";
import { GET as poll } from "@/app/api/pos/inventory/route";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase } from "../support/fake-supabase";
import { asOwner, asStaff, asTablet, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

/** What a tablet still has goes to rpc till_seen before the count, its preview and the poll are worked out. */
const NOW = "2026-12-28T20:30:00.000Z";
const ID = "44444444-4444-4444-8444-444444444444";
const result = {
  status: "unknown", missing: ["unsent_entries"], previous_day: null, opening_float: 100, takings: 50, takings_from: "till", card_total: 0, bizum_total: 0, cash_out: 0, cash_in: 0, expected: null, counted: 150,
  difference: null, float_left: 100, after_count: null, without_bizum: null, unsent_sales: 0, counted_at: NOW, count_id: ID, versions: 1,
};
const body = (more: object = {}) => ({
  event_id: ID, shop_id: 1, day: "2026-12-28", occurred_at: NOW, sent_at: NOW, unsent_sales: 0, device_id: "pos-1", kind: "cash_count",
  payload: { opening_float: 100, card_total: 0, bizum_total: null, bizum_by_tickets: true, float_left: 100, counted: 150, counted_at: NOW },
  waiting: { as_of: NOW, days: ["2026-12-28"] }, ...more,
});
let fake: ReturnType<typeof createFakeSupabase>;
let on: boolean;
let down: boolean;
const send = (route: typeof preview, b: unknown) => route(new Request("http://localhost/api/pos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }));
const calls = () => fake.rpcCalls.map((c) => c.fn).filter((fn) => fn === "till_seen" || fn.includes("cash") || fn === "submit_till_event" || fn === "till_snapshot");

beforeEach(async () => {
  resetRequest();
  await asTablet("till-7");
  [on, down] = [true, false];
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  fake = createFakeSupabase({
    query: () => ({ data: [], error: null }),
    rpc: ({ fn }) => {
      if (fn === "till_seen") return down ? { data: null, error: { code: "57014", message: "timeout", details: "", hint: "" } } : { data: null, error: null };
      if (fn === "note_cash_preview") return { data: result, error: null };
      if (fn === "submit_till_event") return { data: { event_id: ID, duplicate: false, result }, error: null };
      if (fn === "till_snapshot") return { data: { max_ledger_id: 1, rows: [], features: { revision: 1, overrides: [] }, closing: null, server_time: NOW }, error: null };
      return { data: { revision: 1, overrides: [{ key: "cash_count", shop_id: 1, enabled: on }], changes: [] }, error: null };
    },
  });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("says what a count would come to, only to that shop, and stores nothing", async () => {
  await asStaff(1);
  const answer = await send(preview, body());
  expect([answer.status, await answer.json()]).toEqual([200, result]);
  expect(calls()).toEqual(["till_seen", "note_cash_preview"]);
  expect(fake.rpcCalls.find((c) => c.fn === "till_seen")!.args).toEqual({ p_shop_id: 1, p_device_id: "till-7", p_as_of: NOW, p_waiting: ["2026-12-28"], p_session: expect.any(String) });
  expect((fake.rpcCalls.find((c) => c.fn === "note_cash_preview")!.args as { p_event: object }).p_event).toMatchObject({ actor: "staff" });
  expect((fake.rpcCalls.find((c) => c.fn === "note_cash_preview")!.args as { p_event: object }).p_event).not.toHaveProperty("waiting");
  expect((await send(preview, body({ shop_id: 3 }))).status).toBe(403);
  expect((await send(preview, body({ kind: "cash_movement", payload: { direction: "out", reason: "supplier", amount: 1 } }))).status).toBe(400);
  on = false;
  expect((await send(preview, body())).status).toBe(403);
});

it("a count is stored only once it is noted what its tablet still has", async () => {
  await asStaff(1);
  expect((await send(events, body())).status).toBe(200);
  expect(calls()).toEqual(["till_seen", "submit_till_event"]);
  down = true;
  expect((await send(events, body())).status).toBe(503);
  expect(calls()).toEqual(["till_seen", "submit_till_event", "till_seen"]);
});

it("a poll notes the tablet, and never fails for it", async () => {
  await asStaff(1);
  const get = (words: string) => poll(new Request(`http://localhost/api/pos/inventory?v=2&shop=1${words}`));
  const words = `&device=pos-1&as_of=${encodeURIComponent(NOW)}&waiting=2026-12-27,2026-12-28`;
  expect((await get(words)).status).toBe(200);
  expect(calls()).toEqual(["till_seen", "till_snapshot"]);
  expect(fake.rpcCalls.find((c) => c.fn === "till_seen")!.args).toMatchObject({ p_waiting: ["2026-12-27", "2026-12-28"] });
  down = true;
  expect((await get(words)).status).toBe(200);
  expect((await get("&device=pos-1&as_of=nonsense&waiting=")).status).toBe(200);
  await asOwner();
  fake.rpcCalls.length = 0;
  await get(`&device=pos-1&as_of=${encodeURIComponent(NOW)}&waiting=`);
  expect(fake.rpcCalls.find((c) => c.fn === "till_seen")!.args).toMatchObject({ p_waiting: [] });
});
