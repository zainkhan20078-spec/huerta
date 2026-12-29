import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/pos/inventory/route";
import type { Session } from "@/lib/auth/session-token";
import { ConfigError } from "@/lib/env";
import { transferVisibilityFilter } from "@/lib/pos/queries";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase, opArgs, type FakeResult, type QueryCall } from "../support/fake-supabase";
import { asOwner, asStaff, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const TRANSFER_ID = "33333333-3333-4333-8333-333333333333";

const productRow = {
  id: PRODUCT,
  name: "Tomate Daniela",
  category_bracket: "Hortaliza",
  image_url: null,
  default_crate_weight_grams: 10_000,
  current_retail_price_per_kg: 2.49,
  is_promo: false,
  is_active: true,
  updated_at: "2026-12-16T08:00:00.000Z",
};

const transferRow = {
  id: TRANSFER_ID,
  from_shop_id: 3,
  to_shop_id: 1,
  product_id: PRODUCT,
  crates_requested: 2,
  grams_amount: 20_000,
  status: "pending",
  requested_at: "2026-12-16T10:00:00.000Z",
  resolved_at: null,
  requested_by: "Caja Shop 1",
  resolution_note: null,
};

let tables: Record<string, FakeResult>;
let snapshot: FakeResult;
let fake: ReturnType<typeof createFakeSupabase>;

const get = () => GET(new Request("http://localhost/api/pos/inventory"));
const orFilter = (queries: QueryCall[]) => String(opArgs(queries.find((q) => q.table === "stock_transfers") as QueryCall, "or")[0]?.[0]);

beforeEach(() => {
  resetRequest();
  tables = { products: { data: [productRow], error: null }, stock_transfers: { data: [transferRow], error: null } };
  snapshot = { data: { max_ledger_id: 4242, rows: [{ shop_id: 1, product_id: PRODUCT, remaining_grams: 12_340, remaining_crates: 1.2 }] }, error: null };
  fake = createFakeSupabase({ query: (call) => tables[call.table] ?? { data: [], error: null }, rpc: () => snapshot });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/pos/inventory", () => {
  it("401 without a session", async () => {
    const res = await get();
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
  });

  it("returns products, inventory, watermark and transfers with no-store", async () => {
    await asOwner();
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      products: [productRow],
      inventory: [{ shop_id: 1, product_id: PRODUCT, remaining_grams: 12_340, remaining_crates: 1.2 }],
      max_ledger_id: 4242,
      transfers: [transferRow],
    });
    // One call for the stock and the feature switches: the poll makes no extra request.
    expect(fake.rpcCalls.map((c) => c.fn)).toEqual(["till_snapshot"]);
    expect(fake.queries.map((q) => q.table).sort()).toEqual(["products", "stock_transfers"]);
    const products = fake.queries.find((q) => q.table === "products") as QueryCall;
    expect(opArgs(products, "eq")).toContainEqual(["is_active", true]);
    expect(orFilter(fake.queries)).toMatch(/^status\.eq\.pending,resolved_at\.gte\."\d{4}-\d{2}-\d{2}T/);
  });

  it("treats a null watermark (empty ledger) as 0 and numeric strings as numbers; staff see their shop's transfers", async () => {
    await asStaff(2);
    snapshot = { data: { max_ledger_id: null, rows: [{ shop_id: 2, product_id: PRODUCT, remaining_grams: "500", remaining_crates: "0.1" }] }, error: null };
    const body = await (await get()).json();
    expect(body.max_ledger_id).toBe(0);
    expect(body.inventory[0]).toEqual({ shop_id: 2, product_id: PRODUCT, remaining_grams: 500, remaining_crates: 0.1 });
    expect(orFilter(fake.queries)).toContain("and(from_shop_id.eq.2,status.eq.pending)");
    expect(orFilter(fake.queries)).toContain("and(to_shop_id.eq.2,status.eq.pending)");
  });

  describe("for a till that says its shop (?v=2&shop=N)", () => {
    const COLA = "44444444-4444-4444-8444-444444444444";
    const poll = (shop: number) => GET(new Request(`http://localhost/api/pos/inventory?v=2&shop=${shop}`));
    const row = (shop_id: number) => ({ shop_id, product_id: PRODUCT, remaining_grams: 12_340, remaining_crates: 1.2 });
    const cola = { shop_id: 1, product_id: COLA, remaining_units: 36 };

    it("brings the server's time, the closing and the goods by unit, in one call", async () => {
      await asStaff(1);
      tables.products = { data: [productRow, { ...productRow, id: COLA, category_bracket: "Envasados", sold_by: "unit" }], error: null };
      snapshot = { data: { max_ledger_id: 7, rows: [row(1), cola], closing: null, server_time: "2026-12-28T20:40:00+00:00" }, error: null };
      const body = await (await poll(1)).json();
      expect(body).toMatchObject({ server_time: "2026-12-28T20:40:00+00:00", closing: null, inventory: [row(1), cola] });
      expect(body.products).toHaveLength(2);
      expect(fake.rpcCalls).toEqual([{ fn: "till_snapshot", args: { p_shop_id: 1 } }]);
    });

    it("&day brings that day's closing, to the owner only; the stock comes whatever becomes of it", async () => {
      const ofDay = (day: string) => GET(new Request(`http://localhost/api/pos/inventory?v=2&shop=1&day=${day}`));
      snapshot = { data: { max_ledger_id: 7, rows: [row(1)], closing: null, server_time: "2026-12-28T20:40:00+00:00" }, error: null };
      await asStaff(1);
      expect((await ofDay("2026-12-20")).status).toBe(403);
      expect(fake.rpcCalls).toEqual([]);
      await asOwner();
      // The same answer for both calls here: as a closing it cannot be read.
      const body = await (await ofDay("2026-12-20")).json();
      expect(body).toMatchObject({ closing: null, inventory: [row(1)] });
      expect(fake.rpcCalls.map((c) => [c.fn, c.args])).toEqual([["till_snapshot", { p_shop_id: 1 }], ["closing_info", { p_shop_id: 1, p_day: "2026-12-20" }]]);
    });

    it("the stock comes though the closing cannot be read", async () => {
      await asStaff(1);
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      snapshot = { data: { max_ledger_id: 7, rows: [row(1)], closing: { today: 5 }, server_time: 12 }, error: null };
      const body = await (await poll(1)).json();
      expect(body).toMatchObject({ closing: null, inventory: [row(1)] });
      expect(body).not.toHaveProperty("server_time");
    });

    it("403 for the closing of another shop; the owner may see any", async () => {
      await asStaff(2);
      expect((await poll(1)).status).toBe(403);
      expect(fake.rpcCalls).toEqual([]);
      await asOwner();
      expect((await poll(1)).status).toBe(200);
    });

    it("a tablet that may not see other shops' stock does not get it, by unit neither", async () => {
      await asStaff(2);
      snapshot = { data: { max_ledger_id: 7, rows: [row(1), cola, row(2)], features: { overrides: [{ key: "other_shop_stock", shop_id: 2, enabled: false }] } }, error: null };
      expect((await (await poll(2)).json()).inventory).toEqual([row(2)]);
    });

    it("a database from before the closing still gives the stock", async () => {
      await asStaff(1);
      const calls: unknown[] = [];
      fake = createFakeSupabase({
        query: (call) => tables[call.table] ?? { data: [], error: null },
        rpc: (call) => {
          calls.push(call.args);
          return calls.length === 1 ? { data: null, error: { code: "PGRST202", message: "no function" } } : snapshot;
        },
      });
      vi.mocked(getServiceClient).mockReturnValue(fake.client);
      const res = await poll(1);
      expect([res.status, calls]).toEqual([200, [{ p_shop_id: 1 }, {}]]);
    });
  });

  it("503 NOT_CONFIGURED (logged) when the database is not configured", async () => {
    await asOwner();
    vi.mocked(getServiceClient).mockImplementation(() => {
      throw new ConfigError("[supabase-service] missing");
    });
    const res = await get();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "NOT_CONFIGURED", message: "Servicio no configurado. Revisa las variables de entorno." } });
    expect(console.error).toHaveBeenCalledTimes(1);
  });
});

describe("transferVisibilityFilter", () => {
  const since = "2026-12-15T10:00:00.000Z";
  const SID = "99999999-9999-4999-8999-999999999999";
  const owner: Session = { role: "owner", sid: SID, exp: 9_999_999_999 };
  const staff3: Session = { role: "staff", shopId: 3, sid: SID, exp: 9_999_999_999 };

  it("owner: every pending transfer plus those resolved in the window", () => {
    expect(transferVisibilityFilter(owner, since)).toBe(`status.eq.pending,resolved_at.gte."${since}"`);
  });

  it("staff: only transfers involving their shop", () => {
    expect(transferVisibilityFilter(staff3, since)).toBe(
      [
        "and(from_shop_id.eq.3,status.eq.pending)",
        "and(to_shop_id.eq.3,status.eq.pending)",
        `and(from_shop_id.eq.3,resolved_at.gte."${since}")`,
        `and(to_shop_id.eq.3,resolved_at.gte."${since}")`,
      ].join(","),
    );
  });
});
