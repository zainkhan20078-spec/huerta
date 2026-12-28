import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { view } from "../support/day-close-view";
import { purchaseView, SHOPS } from "../support/purchase-view";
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
// A day whose shops have no closing days set and with something sold out: one notice leads to each screen.
vi.mock("@/lib/day-close/data", () => ({ loadDayClose: async () => view({ closingDays: [{ id: 1, name: "Delicias", weekdays: null }] }) }));
vi.mock("@/lib/purchase/data", () => ({ loadPurchase: async () => purchaseView({ closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: null })) }) }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));

const { default: DayClosePage } = await import("@/app/admin/cierre/page");
const { default: PurchasePage } = await import("@/app/admin/compra/page");

const dayClose = async () => hrefs(renderToStaticMarkup(await DayClosePage({ searchParams: Promise.resolve({}) })));
const purchase = async () => hrefs(renderToStaticMarkup(await PurchasePage({ searchParams: Promise.resolve({}) })));

/** Where the links of a rendered page go. */
function hrefs(html: string): string[] {
  return [...html.matchAll(/ href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
}

beforeEach(async () => {
  resetRequest();
  await asOwner();
  h.off = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("links between owner screens that can be switched off", () => {
  it("leads from the day close to the buying screen only while that one is on", async () => {
    const buying = (all: string[]) => all.filter((href) => href.startsWith("/admin/compra"));
    // The next step, and what sold out.
    expect(buying(await dayClose())).toHaveLength(2);
    h.off = ["tomorrow_buying"];
    expect(buying(await dayClose())).toEqual([]);
  });

  it("sends both screens to Funciones for the closing days, which is always there", async () => {
    for (const all of [await dayClose(), await purchase()]) expect(all).toContain("/admin/ajustes#cierre-semanal");
  });
});
