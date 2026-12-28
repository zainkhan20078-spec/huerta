import { Children, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asOwner, resetRequest } from "../support/session";

/**
 * What the day close and the buying screen link to while a screen is switched off in "Funciones"
 * (tests/features/guards.test.ts: the screens themselves).
 */

const h = vi.hoisted(() => ({ off: [] as string[] }));

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
// connection() needs a real request scope.
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceClient: () => ({
    from: () => ({ select: async () => ({ data: h.off.map((key) => ({ key, shop_id: null, enabled: false, baseline: false })), error: null }) }),
  }),
}));
vi.mock("@/lib/day-close/data", () => ({ loadDayClose: async () => ({ closingDaysUnset: true }) }));
vi.mock("@/lib/purchase/data", () => ({
  loadPurchase: async () => ({ closed: null, rows: [], calendar: [], closingDays: [{ id: 1, name: "Tienda 1", weekdays: null }], nextOpenDay: null }),
}));

const { default: DayClosePage } = await import("@/app/admin/cierre/page");
const { default: PurchasePage } = await import("@/app/admin/compra/page");

const dayClose = () => DayClosePage({ searchParams: Promise.resolve({}) });
const purchase = () => PurchasePage({ searchParams: Promise.resolve({}) });

/** Where the links of a page's tree go, those inside a notice's action included (components are not rendered). */
function links(node: ReactNode): string[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ href?: unknown; children?: ReactNode; action?: ReactNode }>(child)) return [];
    const { href, children, action } = child.props;
    return [...(typeof href === "string" ? [href] : []), ...links(action), ...links(children)];
  });
}

beforeEach(async () => {
  resetRequest();
  await asOwner();
  h.off = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("links between owner screens that can be switched off", () => {
  it("leads from the day close to the buying screen only while that one is on", async () => {
    expect(links(await dayClose())).toContain("/admin/compra");
    h.off = ["tomorrow_buying"];
    expect(links(await dayClose())).not.toContain("/admin/compra");
  });

  it("sends both screens to Funciones for the closing days, which is always there", async () => {
    for (const page of [await dayClose(), await purchase()]) expect(links(page)).toContain("/admin/ajustes#cierre-semanal");
  });
});
