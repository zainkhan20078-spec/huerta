import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CashMonthScreen } from "@/components/admin/cash/CashMonthScreen";
import { cashMonth } from "@/lib/admin/cash-month";
import { loadCashMonth } from "@/lib/admin/cash-data";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { defaultCloseDay } from "@/lib/day-close/day";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { getServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { addDays, madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Dinero" };

/** One shop's drawer over a month. ?tienda=3&mes=2026-12; without them the first shop and the evening's month. */
export default async function CashMonthPage({ searchParams }: { searchParams: Promise<{ tienda?: string | string[]; mes?: string | string[] }> }) {
  const { tienda, mes } = await searchParams;
  await requireOwnerPage("/admin/cierre/dinero");

  const now = new Date();
  const today = madridToday(now);
  const db = getServiceClient();
  const overrides = await pageFeatureOverrides();
  const shops = (await loadShops(db)).filter((s) => isOn(overrides, "cash_count", s.id));
  const shop = typeof tienda === "string" ? shops.find((s) => String(s.id) === tienda) : shops[0];
  if (!shop) notFound();

  const asked = typeof mes === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(mes) ? mes : defaultCloseDay(now).slice(0, 7);
  const month = asked > today.slice(0, 7) ? today.slice(0, 7) : asked;
  const from = `${month}-01`;
  const end = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  const { days, sales } = await loadCashMonth(db, shop.id, from, end < today ? end : today);

  return <CashMonthScreen month={month} thisMonth={today.slice(0, 7)} shop={shop} shops={shops} figures={cashMonth(days, sales, today)} days={days} />;
}
