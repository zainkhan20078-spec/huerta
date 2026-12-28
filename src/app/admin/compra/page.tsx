import type { Metadata } from "next";
import { ClosedPurchase } from "@/components/admin/purchase/ClosedPurchase";
import { PurchaseWorkspace } from "@/components/admin/purchase/PurchaseWorkspace";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { isPublicDemo } from "@/lib/public-demo/config";
import { loadPurchase } from "@/lib/purchase/data";
import { defaultPurchaseDay, parsePurchaseDay, PURCHASE_PATH } from "@/lib/purchase/day";
import { getServiceClient } from "@/lib/supabase/server";
import { madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Compra" };

/**
 * How much of each product to buy for a day: the 04:30 message's calculation (adviceFor),
 * shown product by product. ?dia= (default today until the shops open,
 * then tomorrow). It never places an order. A failed read throws to src/app/admin/error.tsx.
 */
export default async function PurchasePage({ searchParams }: { searchParams: Promise<{ dia?: string | string[] }> }) {
  const { dia } = await searchParams;
  await requireOwnerPage(typeof dia === "string" && dia !== "" ? `${PURCHASE_PATH}?dia=${encodeURIComponent(dia)}` : PURCHASE_PATH);

  const now = new Date();
  const { day, problem } = parsePurchaseDay(dia, madridToday(now), defaultPurchaseDay(now));
  const switches = pageFeatureOverrides();
  const [view, overrides] = await Promise.all([loadPurchase(getServiceClient(), day, now, switches), switches]);

  if (view.closed !== null) return <ClosedPurchase view={view} problem={problem} />;
  return <PurchaseWorkspace key={day} view={view} problem={problem} demo={isPublicDemo()} dayClose={isOn(overrides, "day_close") ? DAY_CLOSE_PATH : null} />;
}
