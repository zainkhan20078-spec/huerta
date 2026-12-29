import type { Metadata } from "next";
import { Suspense, type ComponentProps } from "react";
import { DashboardLoading } from "@/components/admin/dashboard/DashboardLoading";
import { DashboardScreen } from "@/components/admin/dashboard/DashboardScreen";
import { PendingTransfers } from "@/components/admin/dashboard/PendingTransfers";
import { loadDashboard, loadTransfers } from "@/lib/admin/dashboard-data";
import { SHOP_IDS } from "@/lib/contracts";
import type { DashboardDto } from "@/lib/admin/dashboard";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { loadClosingLines } from "@/lib/day-close/closing-lines-data";
import type { ClosingLines } from "@/lib/day-close/closing-lines";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { displayShopName } from "@/components/pos/shop-display-name";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { purchaseHref } from "@/lib/purchase/day";
import { addDays, madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Resumen" };

async function Day({ sales, evenings, ...screen }: { sales: Promise<DashboardDto>; evenings: (data: DashboardDto) => Promise<ClosingLines | null> } & Omit<ComponentProps<typeof DashboardScreen>, "data" | "closings">) {
  const data = await sales;
  return <DashboardScreen data={data} closings={await evenings(data)} {...screen} />;
}

/**
 * Owner dashboard (§S7): what waits on the owner, today's sales per shop and the last 7 days.
 * The transfers come with the page and the rest follows under them, in its frame: nobody can say
 * beforehand how many wait, so a frame drawn without them would move when they arrive. For that
 * reason this screen has no loading.tsx, and the navigation shows that it is on its way (AdminNav).
 * A failed read throws to src/app/admin/error.tsx.
 */
export default async function AdminDashboardPage() {
  await requireOwnerPage("/admin");
  const overrides = await pageFeatureOverrides();
  const showTransfers = isOn(overrides, "transfers");
  const showMismatches = isOn(overrides, "price_mismatch");
  const now = new Date();
  const today = madridToday(now);
  // Read side by side. Should it fail first, it is <Day> that throws it.
  const sales = loadDashboard(now, { priceMismatches: showMismatches, typesTotals: SHOP_IDS.filter((shop) => isOn(overrides, "scale_sales", shop)) });
  sales.catch(() => undefined);
  const { shops, transfers } = showTransfers ? await loadTransfers(now) : { shops: [], transfers: [] };
  return (
    <div className="flex flex-col gap-8">
      <PendingTransfers transfers={transfers} shops={shops} today={today} />
      <Suspense fallback={<DashboardLoading />}>
        <Day
          sales={sales}
          evenings={(data) => loadClosingLines(now, overrides, (id) => displayShopName(data.shops, id))}
          showMismatches={showMismatches}
          scanning={isOn(overrides, "invoice_scan")}
          nothingWaits={showTransfers && transfers.every((t) => t.status !== "pending")}
          next={{
            dayClose: isOn(overrides, "day_close") ? DAY_CLOSE_PATH : null,
            buying: isOn(overrides, "tomorrow_buying") ? purchaseHref(addDays(today, 1), now) : null,
          }}
        />
      </Suspense>
    </div>
  );
}
