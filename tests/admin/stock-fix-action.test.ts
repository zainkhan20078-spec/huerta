import { beforeEach, describe, expect, it, vi } from "vitest";
import { asOwner, asStaff, resetRequest } from "../support/session";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), revalidatePath: vi.fn(), feature: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/features/server", () => ({ requireFeature: mocks.feature }));

const { markShopNotOpened, restartShopStock } = await import("@/components/admin/day-close/actions");

describe("what puts a shop's unknown stock right", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRequest();
    mocks.rpc.mockResolvedValue({ data: null, error: null });
  });

  it("marks a day as not opened, and back, and refreshes the screens that show it", async () => {
    await asOwner();
    expect(await markShopNotOpened({ shop_id: 2, day: "2027-02-03", did_not_open: true })).toEqual({ ok: true, data: null });
    await markShopNotOpened({ shop_id: 2, day: "2027-02-03", did_not_open: false });
    expect(mocks.rpc.mock.calls).toEqual([
      ["mark_shop_not_opened", { p_shop_id: 2, p_day: "2027-02-03", p_did_not_open: true }],
      ["mark_shop_not_opened", { p_shop_id: 2, p_day: "2027-02-03", p_did_not_open: false }],
    ]);
    expect(mocks.revalidatePath.mock.calls.slice(0, 3)).toEqual([["/admin"], ["/admin/cierre"], ["/admin/compra"]]);
    expect(mocks.feature).toHaveBeenCalledWith("day_close");
  });

  it("restarts a shop's stock, and says why a day with tickets cannot be marked", async () => {
    await asOwner();
    expect(await restartShopStock({ shop_id: 3 })).toEqual({ ok: true, data: null });
    expect(mocks.rpc.mock.calls).toEqual([["restart_shop_stock", { p_shop_id: 3 }]]);
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "DAY_HAS_TICKETS" } });
    expect(await markShopNotOpened({ shop_id: 1, day: "2027-02-03", did_not_open: true })).toMatchObject({ ok: false, error: { code: "DAY_HAS_TICKETS" } });
  });

  it("is the owner's only, and writes nothing for a bad request", async () => {
    await asStaff(1);
    expect(await restartShopStock({ shop_id: 1 })).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    await asOwner();
    expect(await markShopNotOpened({ shop_id: 1, day: "ayer", did_not_open: true })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
