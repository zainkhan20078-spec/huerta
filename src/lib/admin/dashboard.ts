import { SHOP_IDS, type ShopId } from "@/lib/contracts";
import { roundHalfUp, sumEur } from "@/lib/money";
import { addDays } from "@/lib/time";
import type { DailyShopSalesDto, DashboardDayDto, SalesTotalsDto } from "./types";

/** §S7 dashboard aggregation (pure). Days are Europe/Madrid YYYY-MM-DD strings. */

export const DASHBOARD_DAYS = 7;

export function zeroSales(day: string, shopId: ShopId): DailyShopSalesDto {
  return { day, shop_id: shopId, tickets: 0, revenue: 0, avg_basket: 0, gross_margin_eur: 0 };
}

/** Combined figures: avg basket and margin % are recomputed from the sums, never averaged. */
export function summarizeSales(rows: readonly DailyShopSalesDto[]): SalesTotalsDto {
  const tickets = rows.reduce((acc, r) => acc + r.tickets, 0);
  const revenue = sumEur(rows.map((r) => r.revenue));
  const grossMargin = sumEur(rows.map((r) => r.gross_margin_eur));
  return {
    tickets,
    revenue,
    avg_basket: tickets > 0 ? roundHalfUp(revenue / tickets, 2) : 0,
    gross_margin_eur: grossMargin,
    gross_margin_percent: revenue > 0 ? roundHalfUp((grossMargin / revenue) * 100, 2) : null,
  };
}

/** Margin % of one shop/day, null without revenue. */
export function marginPercent(row: Pick<DailyShopSalesDto, "revenue" | "gross_margin_eur">): number | null {
  return row.revenue > 0 ? roundHalfUp((row.gross_margin_eur / row.revenue) * 100, 2) : null;
}

/** Zero-filled grid: `count` days ending today, newest first, every shop present. */
export function buildDashboardDays(today: string, rows: readonly DailyShopSalesDto[], count = DASHBOARD_DAYS): DashboardDayDto[] {
  const days: DashboardDayDto[] = [];
  for (let i = 0; i < count; i += 1) {
    const day = addDays(today, -i);
    const byShop: Record<ShopId, DailyShopSalesDto> = { 1: zeroSales(day, 1), 2: zeroSales(day, 2), 3: zeroSales(day, 3) };
    for (const r of rows) if (r.day === day) byShop[r.shop_id] = r;
    days.push({ day, byShop, total: summarizeSales(SHOP_IDS.map((id) => byShop[id])) });
  }
  return days;
}
