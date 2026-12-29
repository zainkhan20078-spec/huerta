import { beforeEach, describe, expect, it, vi } from "vitest";
import { DbError } from "@/lib/supabase/read";
import { createFakeSupabase, opArgs, type FakeResult, type QueryCall } from "../support/fake-supabase";
import { uuid } from "./fixtures";

const mocks = vi.hoisted(() => ({ getServiceClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: mocks.getServiceClient }));

const { loadDraftWorkspace } = await import("@/lib/admin/queries");

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: uuid(),
    invoice_id: uuid(),
    product_id: uuid(),
    raw_product_name: "NARANJA",
    brand_name: null,
    crates_bought: 50,
    crates_unloaded: 20,
    total_weight_grams: 500_000,
    weight_per_crate_grams: 10_000,
    cost_per_kg: 1.1,
    markup_percent: 40,
    final_retail_price_per_kg: 1.54,
    is_promo: false,
    proposed_image_url: null,
    needs_review: false,
    status: "draft",
    created_at: "2026-12-16T06:00:00+00:00",
    iva_percent: 4,
    iva_printed: null,
    published_at: null,
    products: { name: "Naranja", category_bracket: "Fruta", image_url: null, current_retail_price_per_kg: 1.5, is_active: true },
    suppliers: { name: "Frutas Ebro SL" },
    invoices: { invoice_number: "A-1", invoice_date: "2026-12-16", source: "ai" },
    unloading_events: [],
    ...overrides,
  };
}

const NOW = new Date("2026-12-16T10:00:00.000Z");

/** The invoice_lines status a query filters on ("draft" / "published"). */
function statusOf(call: QueryCall): unknown {
  return opArgs(call, "eq").find(([column]) => column === "status")?.[1];
}

function useDb(answers: { draft: FakeResult; published: FakeResult }) {
  const fake = createFakeSupabase({
    query: (call) => {
      if (call.table === "shops") return { data: [{ id: 1, name: "Delicias" }], error: null };
      const status = statusOf(call);
      // The reads of the leftovers taken off and of the crates ever scanned have no status.
      if (status === undefined) return { data: [], error: null };
      return status === "published" ? answers.published : answers.draft;
    },
    rpc: () => ({ data: [], error: null }),
  });
  mocks.getServiceClient.mockReturnValue(fake.client);
  return fake;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadDraftWorkspace", () => {
  it("returns the drafts plus recent published lines that still have crates on the van", async () => {
    const draft = row({ products: { name: "Tomate", category_bracket: "Hortaliza", image_url: null, current_retail_price_per_kg: 2, is_active: true } });
    const open = row({ status: "published", products: { name: "Naranja", category_bracket: "Fruta", image_url: null, current_retail_price_per_kg: 1.5, is_active: true } });
    const alsoOpen = row({ status: "published", crates_unloaded: 0, products: { name: "Kiwi", category_bracket: "Fruta", image_url: null, current_retail_price_per_kg: 4, is_active: true } });
    const done = row({ status: "published", crates_unloaded: 50 });
    const fake = useDb({ draft: { data: [draft], error: null }, published: { data: [open, done, alsoOpen], error: null } });

    const ws = await loadDraftWorkspace(NOW, { purchaseCheck: false });
    expect(ws.drafts.map((d) => [d.product_name, d.status])).toEqual([["Tomate", "draft"]]);
    expect(ws.openPublished.map((d) => [d.product_name, d.status, d.crates_bought - d.crates_unloaded])).toEqual([
      ["Kiwi", "published", 50],
      ["Naranja", "published", 30],
    ]);
    expect(ws.shops).toEqual([
      { id: 1, name: "Delicias" },
      { id: 2, name: "Shop 2" },
      { id: 3, name: "Shop 3" },
    ]);

    const published = fake.queries.find((q) => q.table === "invoice_lines" && statusOf(q) === "published");
    expect(published).toBeDefined();
    if (!published) return;
    expect(opArgs(published, "gte")).toEqual([["published_at", "2026-12-09T10:00:00.000Z"]]);
    expect(opArgs(published, "order")).toEqual([["published_at", { ascending: false }]]);
    expect(opArgs(published, "limit")).toEqual([[1000]]);
  });

  it("throws DbError (shown by the admin error boundary) when the published lines cannot be read", async () => {
    useDb({ draft: { data: [], error: null }, published: { data: null, error: { message: "boom", code: "XX000" } } });
    const err = await loadDraftWorkspace(NOW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect(err).toMatchObject({ source: "invoice_lines.open_published", code: "XX000" });
  });

  it("throws DbError for published rows with an unexpected shape", async () => {
    useDb({ draft: { data: [], error: null }, published: { data: [row({ status: "published", crates_bought: "many" })], error: null } });
    const err = await loadDraftWorkspace(NOW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect((err as DbError).message).toMatch(/^invoice_lines\.open_published: unexpected shape \(.*crates_bought/);
  });
});

describe("loadDraftWorkspace in the public demo", () => {
  it.each([
    ["", 1000],
    ["1", 150],
  ])("with PUBLIC_DEMO=%j reads at most %i published lines", async (flag, max) => {
    vi.stubEnv("PUBLIC_DEMO", flag);
    try {
      const fake = useDb({ draft: { data: [], error: null }, published: { data: [], error: null } });
      await loadDraftWorkspace(NOW);
      const published = fake.queries.find((call) => call.table === "invoice_lines" && statusOf(call) === "published")!;
      expect(opArgs(published, "limit")).toEqual([[max]]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
