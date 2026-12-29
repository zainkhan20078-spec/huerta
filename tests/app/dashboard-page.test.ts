import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildDashboardDays, type DashboardDto, type TransferDto } from "@/lib/admin/dashboard";
import { normalizeShops } from "@/lib/shops";
import type { ShopDay } from "@/lib/shop-day";
import { asOwner, resetRequest } from "../support/session";

/**
 * How /admin arrives. Nobody can say beforehand how many transfers wait, and a frame drawn without
 * them would move when they came: they are in the first HTML, over the frame of the rest.
 */

const SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
const transfer: TransferDto = { id: "t1", from_shop_id: 3, to_shop_id: 1, product_id: "p", product_name: "Kiwi", crates_requested: 1, grams_amount: 5_000, requested_at: "2026-12-28T07:30:00Z", requested_by: null, status: "pending" };

const h = vi.hoisted(() => ({ off: [] as string[], transfers: vi.fn(), dashboard: vi.fn() }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
// connection() needs a real request scope.
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceClient: () => ({
    from: () => ({ select: async () => ({ data: h.off.map((key) => ({ key, shop_id: null, enabled: false, baseline: false })), error: null }) }),
  }),
}));
vi.mock("@/lib/admin/dashboard-data", () => ({ loadTransfers: h.transfers, loadDashboard: h.dashboard }));
vi.mock("@/app/admin/actions", () => ({ approveTransfer: vi.fn(), rejectTransfer: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));

const { default: DashboardPage } = await import("@/app/admin/page");

function dashboard(): DashboardDto {
  const days = [1, 2, 3].map((shop_id): ShopDay => ({
    shop_id, day: "2026-12-28", state: "detail", opening: "open", today: true, first_record: "2026-12-01", part_day: false, sells_on: "till",
    revenue: 30, tickets: 3, booking_id: null, covers_from: null, covers_to: null, scale_unused: false, lines: 3,
    gross_margin_eur: 9, margin: 9, cost_known_revenue: 30, lines_without_cost: 0,
  }));
  return { today: "2026-12-28", asOf: "2026-12-28T12:42:00Z", shops: SHOPS, days: buildDashboardDays({ today: "2026-12-28", shops: SHOPS, days, closures: new Map(), closingDays: [] }), typesTotals: [], closingDaysUnset: false, priceMismatches: [], draftCount: 5 };
}

/** The page's HTML as it is sent: what comes first, and then the rest. */
async function arrivals(): Promise<{ first: string; answer: () => void; rest: () => Promise<string> }> {
  let answer = () => {};
  h.dashboard.mockReturnValue(new Promise<DashboardDto>((resolve) => (answer = () => resolve(dashboard()))));
  const reader = (await renderToReadableStream(await DashboardPage())).getReader();
  const decoder = new TextDecoder();
  const first = decoder.decode((await reader.read()).value);
  return {
    first,
    answer,
    rest: async () => {
      let html = "";
      for (let part = await reader.read(); !part.done; part = await reader.read()) html += decoder.decode(part.value);
      return html;
    },
  };
}

beforeEach(async () => {
  resetRequest();
  await asOwner();
  h.off = [];
  h.transfers.mockReset().mockResolvedValue({ shops: SHOPS, transfers: [transfer] });
});

describe("the dashboard's page", () => {
  it("brings the transfers that wait with its first HTML, over the frame of the rest", async () => {
    const { first, answer, rest } = await arrivals();
    expect(first.indexOf("Tienda 1 pide 1 caja de Kiwi a Tienda 3")).toBeGreaterThan(-1);
    expect(first.indexOf("Cargando las ventas de hoy")).toBeGreaterThan(first.indexOf("Tienda 1 pide 1 caja de Kiwi a Tienda 3"));
    expect(first).not.toContain("Últimos 7 días</h2>");
    answer();
    const later = await rest();
    expect(later).toContain("Hoy, lunes 28 de diciembre");
    expect(later).not.toContain("No hay traspasos pendientes.");
  });

  it("says that none wait once the rest is there, below it", async () => {
    h.transfers.mockResolvedValue({ shops: SHOPS, transfers: [{ ...transfer, status: "approved" }] });
    const { first, answer, rest } = await arrivals();
    expect(first).toContain("Aprobado");
    answer();
    expect(await rest()).toContain("No hay traspasos pendientes.");
  });

  it("does not even read the transfers while they are switched off", async () => {
    h.off = ["transfers"];
    const { first, answer, rest } = await arrivals();
    expect(first).toContain("Cargando las ventas de hoy");
    answer();
    expect(await rest()).not.toContain("raspasos");
    expect(h.transfers).not.toHaveBeenCalled();
  });
});
