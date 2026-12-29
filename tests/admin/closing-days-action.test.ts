import { beforeEach, describe, expect, it, vi } from "vitest";
import { asOwner, asStaff, resetRequest } from "../support/session";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), revalidatePath: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ rpc: mocks.rpc }) }));

const { saveClosingDays } = await import("@/components/admin/settings/actions");

const input = {
  shops: [
    { shop_id: 1 as const, weekdays: [0] },
    { shop_id: 2 as const, weekdays: [] },
  ],
};

describe("saveClosingDays", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRequest();
    mocks.rpc.mockResolvedValue({ data: null, error: null });
  });

  it("saves each shop through the RPC and refreshes both screens", async () => {
    await asOwner();
    expect(await saveClosingDays(input)).toEqual({ ok: true, data: { saved: 2 } });
    expect(mocks.rpc.mock.calls).toEqual([
      ["set_shop_closed_weekdays", { p_shop_id: 1, p_weekdays: [0] }],
      ["set_shop_closed_weekdays", { p_shop_id: 2, p_weekdays: [] }],
    ]);
    expect(mocks.revalidatePath.mock.calls).toEqual([["/admin"], ["/admin/compra"], ["/admin/cierre"]]);
  });

  it("is the owner's only, and refuses a shop that never opens before writing anything", async () => {
    await asStaff(1);
    expect(await saveClosingDays(input)).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    await asOwner();
    expect(await saveClosingDays({ shops: [{ shop_id: 1, weekdays: [0, 1, 2, 3, 4, 5, 6] }] })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
