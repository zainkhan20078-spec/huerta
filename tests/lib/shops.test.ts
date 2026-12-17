import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeShops, shopLabel, shopName } from "@/lib/shops";
import { DbError } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShops, loadShopsOrLabels } from "@/lib/supabase/shops";

describe("shop names (client-safe)", () => {
  it("shopLabel is the spec's name", () => {
    expect(shopLabel(2)).toBe("Shop 2");
  });

  it("shopName prefers the configured name and falls back to the label for missing or blank names", () => {
    const shops = [
      { id: 1, name: "Delicias" },
      { id: 2, name: "   " },
    ];
    expect(shopName(shops, 1)).toBe("Delicias");
    expect(shopName(shops, 2)).toBe("Shop 2");
    expect(shopName(shops, 3)).toBe("Shop 3");
  });

  it("normalizeShops always returns shops 1..3 in order, trimmed, ignoring unknown ids", () => {
    expect(normalizeShops([{ id: 3, name: " Centro " }, { id: 9, name: "Ghost" }, { id: 1, name: "Delicias" }])).toEqual([
      { id: 1, name: "Delicias" },
      { id: 2, name: "Shop 2" },
      { id: 3, name: "Centro" },
    ]);
    expect(normalizeShops([])).toEqual([
      { id: 1, name: "Shop 1" },
      { id: 2, name: "Shop 2" },
      { id: 3, name: "Shop 3" },
    ]);
  });
});

/** db.from("shops").select("id, name").order("id") answering `result`. */
function shopsClient(result: { data: unknown; error: { message: string } | null }) {
  const calls: string[] = [];
  const query = {
    select: (columns: string) => (calls.push(`select:${columns}`), query),
    order: async (column: string) => (calls.push(`order:${column}`), result),
  };
  // Only the one query loadShops makes.
  const client = { from: (table: string) => (calls.push(`from:${table}`), query) } as unknown as ServiceClient;
  return { client, calls };
}

describe("loadShops / loadShopsOrLabels (server)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("reads the shops table and normalizes it (numeric ids as strings accepted)", async () => {
    const { client, calls } = shopsClient({ data: [{ id: "2", name: "Actur" }], error: null });
    expect(await loadShops(client)).toEqual([
      { id: 1, name: "Shop 1" },
      { id: 2, name: "Actur" },
      { id: 3, name: "Shop 3" },
    ]);
    expect(calls).toEqual(["from:shops", "select:id, name", "order:id"]);
  });

  it("loadShops throws DbError; loadShopsOrLabels logs a warning and answers the labels", async () => {
    const failing = shopsClient({ data: null, error: { message: "timeout" } });
    await expect(loadShops(failing.client)).rejects.toBeInstanceOf(DbError);
    expect(await loadShopsOrLabels(failing.client, "bot")).toEqual(normalizeShops([]));
    expect(JSON.parse(String(vi.mocked(console.warn).mock.calls[0][0]))).toEqual({
      level: "warn",
      event: "shops.names_unavailable",
      source: "bot",
      err: { name: "DbError", message: "shops: timeout", code: null, cause: { name: "Object", message: "timeout", code: null } },
    });
  });
});
