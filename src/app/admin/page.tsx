import type { Metadata } from "next";
import { Suspense, type ComponentProps } from "react";
import { DashboardLoading } from "@/components/admin/dashboard/DashboardLoading";
import { DashboardScreen } from "@/components/admin/dashboard/DashboardScreen";
import { PendingTransfers } from "@/components/admin/dashboard/PendingTransfers";
import { loadDashboard, loadTransfers } from "@/lib/admin/dashboard-data";
import type { DashboardDto } from "@/lib/admin/dashboard";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { purchaseHref } from "@/lib/purchase/day";
import { loadPartDays, tillOffShops } from "@/lib/shop-facts";
import { getServiceClient } from "@/lib/supabase/server";
import { addDays, madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Resumen" };

async function Day({ sales, ...screen }: { sales: Promise<DashboardDto> } & Omit<ComponentProps<typeof DashboardScreen>, "data">) {
  return <DashboardScreen data={await sales} {...screen} />;
}

/** Today without a ticket is unknown where the till is off, or was for part of the day. */
async function loadDay(now: Date, overrides: readonly FeatureOverride[], priceMismatches: boolean): Promise<DashboardDto> {
  const switched = (await loadPartDays(getServiceClient(), overrides)).filter((p) => p.day === madridToday(now)).map((p) => p.shop_id);
  return loadDashboard(now, { priceMismatches, tillOff: [...tillOffShops(overrides), ...switched] });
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
  const sales = loadDay(now, overrides, showMismatches);
  sales.catch(() => undefined);
  const { shops, transfers } = showTransfers ? await loadTransfers(now) : { shops: [], transfers: [] };
  return (
    <div className="flex flex-col gap-8">
      <PendingTransfers transfers={transfers} shops={shops} today={today} />
      <Suspense fallback={<DashboardLoading />}>
        <Day
          sales={sales}
          showMismatches={showMismatches}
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
