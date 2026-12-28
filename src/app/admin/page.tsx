import type { Metadata } from "next";
import { PendingTransfers } from "@/components/admin/dashboard/PendingTransfers";
import { PriceMismatches } from "@/components/admin/dashboard/PriceMismatches";
import { TodayShopCards } from "@/components/admin/dashboard/TodayShopCards";
import { UnloadingLink } from "@/components/admin/dashboard/UnloadingLink";
import { WeekSalesTable } from "@/components/admin/dashboard/WeekSalesTable";
import { RefreshButton } from "@/components/admin/RefreshButton";
import { Badge } from "@/components/ui/Badge";
import { loadDashboard } from "@/lib/admin/queries";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { formatInt } from "@/lib/money";
import { demoClosure } from "@/lib/public-demo/closed-day";
import { formatLongDayEs } from "@/lib/time";

export const metadata: Metadata = { title: "Resumen" };

/**
 * Owner dashboard. What waits on the owner comes first (pending transfers, drafts to
 * publish), then §S7: today's sales per shop and the last 7 days. A failed read throws
 * to src/app/admin/error.tsx.
 */
export default async function AdminDashboardPage() {
  await requireOwnerPage("/admin");
  const overrides = await pageFeatureOverrides();
  const transfersOn = isOn(overrides, "transfers");
  const mismatchesOn = isOn(overrides, "price_mismatch");
  const { today, shops, days, priceMismatches, pendingTransfers, draftCount } = await loadDashboard(new Date(), {
    transfers: transfersOn,
    priceMismatches: mismatchesOn,
  });
  // Public demo only: on a holiday, show the last day of trade instead of an empty today.
  const closure = await demoClosure(today);
  const lastTrade = closure === null ? undefined : days.find((d) => d.total.tickets > 0);

  return (
    <div className="flex flex-col gap-6 pb-8">
      {transfersOn ? (
        <section aria-labelledby="transfers-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="transfers-heading" className="text-xl font-bold">
              Traspasos pendientes{" "}
              <Badge tone="neutral" shape="pill" className="align-middle">
                {formatInt(pendingTransfers.length)}
              </Badge>
            </h2>
            <RefreshButton />
          </div>
          <PendingTransfers transfers={pendingTransfers} shops={shops} today={today} />
        </section>
      ) : (
        <div className="flex justify-end">
          <RefreshButton />
        </div>
      )}

      <UnloadingLink draftCount={draftCount} />

      <section aria-labelledby="today-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="today-heading" className="text-xl font-bold">
            {closure === null ? "Hoy, " : `Cerrado hoy (${closure}), `}
            <span className="num">{formatLongDayEs(today)}</span>
          </h2>
          {lastTrade && (
            <p className="text-ink-muted">
              Último día de venta: <span className="num">{formatLongDayEs(lastTrade.day)}</span>
            </p>
          )}
        </div>
        <TodayShopCards day={lastTrade ?? days[0]} shops={shops} />
      </section>

      {mismatchesOn && (
        <section aria-labelledby="mismatch-heading" className="flex flex-col gap-3">
          <h2 id="mismatch-heading" className="text-xl font-bold">
            Precios distintos hoy{" "}
            <Badge tone="neutral" shape="pill" className="align-middle">
              {formatInt(priceMismatches.reduce((acc, m) => acc + m.lines, 0))}
            </Badge>
          </h2>
          <PriceMismatches mismatches={priceMismatches} shops={shops} />
        </section>
      )}

      <section aria-labelledby="week-heading" className="flex flex-col gap-3">
        <h2 id="week-heading" className="text-xl font-bold">
          Últimos 7 días
        </h2>
        <WeekSalesTable days={days} shops={shops} today={today} />
      </section>
    </div>
  );
}
