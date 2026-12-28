import type { Metadata } from "next";
import { DashboardScreen } from "@/components/admin/dashboard/DashboardScreen";
import { loadDashboard } from "@/lib/admin/queries";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { isPublicDemo } from "@/lib/public-demo/config";
import { purchaseHref } from "@/lib/purchase/day";
import { tillOffShops } from "@/lib/shop-facts";
import { addDays } from "@/lib/time";

export const metadata: Metadata = { title: "Resumen" };

/**
 * Owner dashboard (§S7): what waits on the owner, today's sales per shop and the last 7 days.
 * A failed read throws to src/app/admin/error.tsx.
 */
export default async function AdminDashboardPage() {
  await requireOwnerPage("/admin");
  const overrides = await pageFeatureOverrides();
  const show = { transfers: isOn(overrides, "transfers"), priceMismatches: isOn(overrides, "price_mismatch") };
  const now = new Date();
  const data = await loadDashboard(now, { ...show, tillOff: tillOffShops(overrides) });
  return (
    <DashboardScreen
      data={data}
      show={show}
      next={{
        dayClose: isOn(overrides, "day_close") ? DAY_CLOSE_PATH : null,
        buying: isOn(overrides, "tomorrow_buying") ? purchaseHref(addDays(data.today, 1), now) : null,
      }}
      demo={isPublicDemo()}
    />
  );
}
