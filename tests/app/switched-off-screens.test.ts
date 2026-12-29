import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { view } from "../support/day-close-view";
import { GRAPE, purchaseView, SHOPS } from "../support/purchase-view";
import { asOwner, resetRequest } from "../support/session";

/**
 * What the day close and the buying screen link to while a screen is switched off in "Funciones"
 * (tests/features/guards.test.ts: the screens themselves).
 */

const h = vi.hoisted(() => ({ off: [] as string[], tillsOff: [] as number[] }));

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
// The links are the calculation's: his order, which adds none, is not read here.
vi.mock("@/lib/purchase/data", () => ({
  orderSwitches: () => ({ writing: false, money: false }),
  loadOrdering: async () => ({
    data: null,
    switches: { writing: false, money: false },
    view: purchaseView({
      closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: null })),
      // A day of the first shop is missing, and so is its stock.
      currency: { shops: [{ shop_id: 1, gap_before: "2026-12-26", gap_on_day: false }], since: [{ shop_id: 1, product_id: GRAPE, day: "2026-12-01" }] },
      tillsOff: h.tillsOff,
    }),
  }),
}));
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
  h.tillsOff = [];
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

  it("leads from an unknown stock to the day close, where it is put right, while that one and the till are on", async () => {
    const close = (all: string[]) => all.filter((href) => href.startsWith("/admin/cierre"));
    // In the notice of the wide screen and of the phone.
    expect(close(await purchase()).length).toBeGreaterThan(0);
    h.off = ["day_close"];
    expect(close(await purchase())).toEqual([]);
    h.off = [];
    h.tillsOff = [1];
    expect(close(await purchase())).toEqual([]);
  });

  it("sends both screens to Funciones for the closing days, which is always there", async () => {
    for (const all of [await dayClose(), await purchase()]) expect(all).toContain("/admin/ajustes#cierre-semanal");
  });
});
