import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { loadDashboard, loadTransfers, TRANSFERS_SELECT } from "@/lib/admin/dashboard-data";
import { DRAFT_LINES_SELECT } from "@/lib/admin/query-parsers";
import { BASE_URL, ROOT, demoClient, demoFetch, setupDemoEnv, type DemoEnv } from "./helpers";

/**
 * The real supabase/migrations/*.sql + supabase/seed.sql through the demo backend, with the
 * query shapes the app actually sends. Skipped when the migrations are not there.
 */

// loadDashboard builds its own client from the environment: hand it the in-process demo one.
vi.mock("@/lib/supabase/server", async () => {
  const { demoClient } = await import("./helpers");
  return { getServiceClient: () => demoClient() };
});

/** supabase/seed.sql: 24 products, 22 of them active. */
const SEED = { products: 24, activeProducts: 22 } as const;
const DraftLineSchema = z.object({ id: z.string(), crates_bought: z.number(), crates_unloaded: z.number() });

const migrationsDir = path.join(ROOT, "supabase", "migrations");
const hasMigrations = existsSync(migrationsDir) && readdirSync(migrationsDir).some((f) => f.endsWith(".sql"));

let env: DemoEnv;
let db: SupabaseClient;

describe.skipIf(!hasMigrations)("real migration + seed", () => {
  beforeAll(async () => {
    env = await setupDemoEnv();
    db = demoClient();
  });

  afterAll(async () => {
    await env?.cleanup();
  });

  it("serves the seeded catalogue with numeric prices as numbers", async () => {
    const { data, error } = await db.from("products").select("id, name, category_bracket, current_retail_price_per_kg, is_active").order("name");
    expect(error).toBeNull();
    expect(data).toHaveLength(SEED.products);
    for (const p of data ?? []) expect(typeof p.current_retail_price_per_kg).toBe("number");

    const head = await db.from("products").select("id", { count: "exact", head: true }).eq("is_active", true);
    expect(head.error).toBeNull();
    expect(head.count).toBe(SEED.activeProducts);
  });

  it("answers the admin draft-lines and pending-transfer selects", async () => {
    const drafts = await db.from("invoice_lines").select(DRAFT_LINES_SELECT).eq("status", "draft").order("created_at", { ascending: true });
    expect(drafts.error).toBeNull();
    for (const line of (drafts.data ?? []) as unknown as Record<string, unknown>[]) {
      expect(line.products).toEqual(expect.objectContaining({ name: expect.any(String) }));
      expect(Array.isArray(line.unloading_events)).toBe(true);
    }

    const transfers = await db.from("stock_transfers").select(TRANSFERS_SELECT).eq("status", "pending");
    expect(transfers.error).toBeNull();
  });

  it("keeps a decided transfer on the dashboard for ten minutes, in its place among the ones that wait", async () => {
    const { data } = await db.from("products").select("id").limit(1);
    const now = Date.now();
    const minutesAgo = (n: number) => new Date(now - n * 60_000).toISOString();
    const request = (from_shop_id: number, asked: number, decided: number | null, status: "pending" | "approved" | "rejected") => ({ from_shop_id, to_shop_id: 1, product_id: data?.[0].id ?? "", crates_requested: 1, grams_amount: 1_000, requested_by: "prueba", requested_at: minutesAgo(asked), resolved_at: decided === null ? null : minutesAgo(decided), status });
    const { error } = await db.from("stock_transfers").insert([request(2, 90, 11, "approved"), request(3, 60, 9, "rejected"), request(2, 30, null, "pending"), request(3, 20, 1, "approved")]);
    expect(error).toBeNull();
    const { transfers } = await loadTransfers(new Date(now));
    expect(transfers.filter((t) => t.requested_by === "prueba").map((t) => t.status)).toEqual(["rejected", "pending", "approved"]);
    await db.from("stock_transfers").delete().eq("requested_by", "prueba");
  });

  it("accepts the POS transfer visibility filter (or/and with quoted timestamps)", async () => {
    const since = `resolved_at.gte."${new Date(Date.now() - 86_400_000).toISOString()}"`;
    const filter = [`and(from_shop_id.eq.1,status.eq.pending)`, `and(to_shop_id.eq.1,status.eq.pending)`, `and(from_shop_id.eq.1,${since})`, `and(to_shop_id.eq.1,${since})`].join(",");
    const { error } = await db.from("stock_transfers").select("*").or(filter).order("requested_at", { ascending: false }).limit(50);
    expect(error).toBeNull();
  });

  it("runs RPCs: jsonb, boolean, setof and the CRATES_EXCEED_REMAINING error", async () => {
    const snapshot = await db.rpc("inventory_snapshot");
    expect(snapshot.error).toBeNull();
    expect(snapshot.data).not.toBeNull();

    const cron = await db.rpc("try_start_cron_run", { p_job_name: "demo-smoke", p_run_date: "2026-12-16" });
    expect(cron.error).toBeNull();
    expect(typeof cron.data).toBe("boolean");

    const pin = await db.rpc("begin_pin_attempt", { p_client_key: "demo-smoke" });
    expect(pin.error).toBeNull();
    expect(pin.data).toEqual({ attempt_id: expect.any(Number), locked: null });

    const spoilage = await db.rpc("daily_spoilage", { p_day: "2000-01-01" });
    expect(spoilage.error).toBeNull();
    expect(spoilage.data).toEqual([]);

    const line = await db.from("invoice_lines").select("id, crates_bought, crates_unloaded").eq("status", "draft").limit(1).single();
    expect(line.error).toBeNull();
    const draft = DraftLineSchema.parse(line.data);
    const { data, error } = await db.rpc("record_unloading_event", {
      p_invoice_line_id: draft.id,
      p_shop_id: 1,
      p_confirmed_crates: draft.crates_bought - draft.crates_unloaded + 1,
    });
    expect(data).toBeNull();
    expect(error?.message).toBe("CRATES_EXCEED_REMAINING");
  });

  it("hands the owner dashboard today's sales at another price than the list price", async () => {
    expect((await loadDashboard()).priceMismatches).toEqual([]); // the seed sells at list price

    const product = await db.from("products").select("id, name").eq("name", "Lechuga").single();
    const { id, name } = z.object({ id: z.string(), name: z.string() }).parse(product.data);
    const sale = await db.rpc("record_sale", {
      p_sale_id: "7c000000-0000-4000-8000-0000000000aa",
      p_shop_id: 2,
      p_payment_method: "cash",
      p_items: [{ product_id: id, grams_sold: 500, price_per_kg: 1.5 }],
    });
    expect(sale.error).toBeNull();

    expect((await loadDashboard()).priceMismatches).toEqual([
      { shop_id: 2, product_id: id, product_name: name, sold_price_per_kg: 1.5, list_price_per_kg: 1.99, lines: 1 },
    ]);
  });

  it("exposes the migration's storage buckets", async () => {
    const { data, error } = await db.storage.listBuckets();
    expect(error).toBeNull();
    const ids = (data ?? []).map((b) => b.id);
    expect(ids).toEqual(expect.arrayContaining(["product-images", "invoice-scans", "unloading-photos"]));
    expect(data?.find((b) => b.id === "product-images")?.public).toBe(true);

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const up = await db.storage.from("product-images").upload("smoke/test.png", png, { contentType: "image/png" });
    expect(up.error).toBeNull();
    const res = await demoFetch(`${BASE_URL}/storage/v1/object/public/product-images/smoke/test.png`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
  });
});
