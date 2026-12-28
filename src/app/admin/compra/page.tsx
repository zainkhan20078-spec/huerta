import type { Metadata } from "next";
import { ClosedPurchase } from "@/components/admin/purchase/ClosedPurchase";
import { PurchaseWorkspace } from "@/components/admin/purchase/PurchaseWorkspace";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { isPublicDemoForDisplay } from "@/lib/public-demo/state";
import { loadPurchase } from "@/lib/purchase/data";
import { defaultPurchaseDay, parsePurchaseDay, PURCHASE_PATH } from "@/lib/purchase/day";
import { getServiceClient } from "@/lib/supabase/server";
import { madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Compra" };

/**
 * How much of each product to buy for a day: the 04:30 message's calculation
 * (computeForecast), shown product by product. ?dia= (default today until the shops open,
 * then tomorrow). It never places an order. A failed read throws to src/app/admin/error.tsx.
 */
export default async function PurchasePage({ searchParams }: { searchParams: Promise<{ dia?: string | string[] }> }) {
  const { dia } = await searchParams;
  await requireOwnerPage(typeof dia === "string" && dia !== "" ? `${PURCHASE_PATH}?dia=${encodeURIComponent(dia)}` : PURCHASE_PATH);

  const now = new Date();
  const { day, problem } = parsePurchaseDay(dia, madridToday(now), defaultPurchaseDay(now));
  const view = await loadPurchase(getServiceClient(), day, now);

  if (view.closed !== null) return <ClosedPurchase view={view} problem={problem} />;
  return <PurchaseWorkspace key={day} view={view} problem={problem} demo={await isPublicDemoForDisplay()} />;
}
