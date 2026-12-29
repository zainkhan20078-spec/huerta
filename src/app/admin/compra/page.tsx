import type { Metadata } from "next";
import { cache, type ReactNode } from "react";
import { CopyMark } from "@/components/offline/CopyMark";
import { PurchaseCopy } from "@/components/offline/PurchaseCopy";
import { ClosedPurchase } from "@/components/admin/purchase/ClosedPurchase";
import { PurchaseWorkspace } from "@/components/admin/purchase/PurchaseWorkspace";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { getSession } from "@/lib/auth/session";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { isPublicDemo } from "@/lib/public-demo/config";
import { loadOrdering } from "@/lib/purchase/data";
import { chooseDay } from "@/lib/purchase/day-data";
import { parsePurchaseDay, PURCHASE_PATH, skippedToSentence } from "@/lib/purchase/day";
import { purchaseTitle } from "@/lib/purchase/words";
import { getServiceClient } from "@/lib/supabase/server";
import { formatLongDayEs, madridToday } from "@/lib/time";

type SearchParams = Promise<{ dia?: string | string[] }>;

/** One moment and one day without ?dia= for the tab and the page. */
const opening = cache(async () => {
  const now = new Date();
  return { now, fallback: await chooseDay(getServiceClient(), now, await pageFeatureOverrides()) };
});

/** The tab says for which day, as the h1 does. */
export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const { now, fallback } = await opening();
  const { day } = parsePurchaseDay((await searchParams).dia, madridToday(now), fallback);
  return { title: purchaseTitle(day, madridToday(now)) };
}

/**
 * How much of each product to buy for a day: the 04:30 message's calculation (adviceFor),
 * shown product by product. ?dia= (default today until the shops open,
 * then tomorrow). It never places an order. A failed read throws to src/app/admin/error.tsx.
 */
export default async function PurchasePage({ searchParams }: { searchParams: SearchParams }) {
  const { dia } = await searchParams;
  await requireOwnerPage(typeof dia === "string" && dia !== "" ? `${PURCHASE_PATH}?dia=${encodeURIComponent(dia)}` : PURCHASE_PATH);
  // Before anything slow: once a visitor has left, a page can no longer read its cookies.
  const session = await getSession();

  const { now, fallback } = await opening();
  const { day, problem } = parsePurchaseDay(dia, madridToday(now), fallback);
  const flags = pageFeatureOverrides();
  const [{ view, data, switches }, overrides] = await Promise.all([loadOrdering(getServiceClient(), day, now, flags), flags]);

  const keeps = isOn(overrides, "offline_pages");
  const address = dia === undefined ? PURCHASE_PATH : `${PURCHASE_PATH}?dia=${day}`;
  /** "Abrir sin red": what is said of it, and what the device keeps. Last, so that a page that stops half-way is not kept. */
  const offline = (page: ReactNode) => (
    <>
      <PurchaseCopy key={address} address={address} on={keeps} asOf={view.asOf} />
      {page}
      {problem === null && session !== null && (
        <CopyMark mark={keeps ? { kind: "purchase", who: "owner", label: `Compra del ${formatLongDayEs(day)}`, at: now.getTime(), sessionEnds: session.exp * 1000 } : "off"} />
      )}
    </>
  );

  if (view.closed !== null) return offline(<ClosedPurchase view={view} problem={problem} />);
  // Not where he chose the day himself.
  const skipped = dia === undefined && switches.writing ? skippedToSentence(day, madridToday(now)) : null;
  return offline(
    <PurchaseWorkspace key={day} skipped={skipped} view={view} data={data} switches={switches} problem={problem} demo={isPublicDemo()} dayClose={isOn(overrides, "day_close") ? DAY_CLOSE_PATH : null} priceChange={isOn(overrides, "direct_price")} />,
  );
}
