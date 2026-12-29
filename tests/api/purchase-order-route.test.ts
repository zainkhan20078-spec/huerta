import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/admin/purchase-order/route";
import type { FeatureOverride } from "@/lib/features/resolve";
import { parseBudget } from "@/lib/purchase/money";
import { addBudget, addLines, EMPTY, pendingCount, requestOf, settled } from "@/lib/purchase/save-queue";

/** DECISIONS 95: the crates and the budget are saved apart, and "1.200" is twelve hundred. */

const saved = vi.fn();
let switches: FeatureOverride[] = [];
vi.mock("@/lib/auth/session", () => ({ requireOwner: vi.fn() }));
vi.mock("@/lib/features/server", () => ({ loadFeatureOverrides: async () => switches }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({}) }));
vi.mock("@/lib/supabase/rpc-errors", () => ({
  callRpc: async (_db: unknown, _name: string, args: { p_changes: unknown }) => {
    saved(args.p_changes);
    return { market_day: "2026-12-30", budget: null, budget_set: false, last_budget: null, last_budget_day: null, updated_at: "2026-12-29T10:00:00Z", lines: [] };
  },
}));

const off = (key: string): FeatureOverride => ({ key, shop_id: null, enabled: false });
const LINE = { product_id: "11111111-1111-4111-8111-111111111111", crates: 3, calculated: 2, written_at: "2026-12-29T10:00:00.000Z" };
const send = async (body: object) => {
  const response = await POST(new Request("http://localhost/api/admin/purchase-order", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: (await response.json()) as { dropped?: string[] } };
};

beforeEach(() => {
  saved.mockClear();
  switches = [];
});

describe("POST /api/admin/purchase-order with a switch off", () => {
  const queued = addBudget(addLines(EMPTY, [LINE]), 600, "2026-12-29T09:00:00.000Z");
  const request = requestOf(queued, "2026-12-30");

  it.each([
    ["buy_budget", "budget", ["lines"]],
    ["buy_order", "lines", ["budget", "budget_at"]],
  ])("with %s off saves the rest, says what it dropped, and the phone lets go of it", async (key, dropped, kept) => {
    switches = [off(key)];
    const { status, body } = await send(request);
    expect(status).toBe(200);
    expect(Object.keys(saved.mock.calls[0][0] as object).sort()).toEqual(kept);
    expect(body.dropped).toEqual([dropped]);
    expect(pendingCount(settled(queued, request, true))).toBe(0);
  });

  it("saves both and drops nothing while both are on", async () => {
    const { body } = await send(request);
    expect(body.dropped).toBeUndefined();
  });
});

it("reads a dot before exactly three digits as thousands", () => {
  expect(["1.200", "1.200,50", "12.000 €", "1200", "600,5", "12.50", "1.2"].map(parseBudget)).toEqual([1200, 1200.5, 12000, 1200, 600.5, 12.5, 1.2]);
  expect(["1,200.50", "1.20,0", "1200.500", "0", ""].map(parseBudget)).toEqual([null, null, null, null, null]);
});
