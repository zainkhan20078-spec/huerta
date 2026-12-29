import type { Metadata } from "next";
import { DayCloseScreen } from "@/components/admin/day-close/DayCloseScreen";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { CLOSING_DAYS_HREF } from "@/lib/closing-days";
import { loadDayClose } from "@/lib/day-close/data";
import { DAY_CLOSE_PATH, defaultCloseDay, parseDayParam } from "@/lib/day-close/day";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { buyingAfter } from "@/lib/purchase/day";
import { getServiceClient } from "@/lib/supabase/server";
import { madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Cierre del día" };

/**
 * Read-only: does one day add up, per shop and per product, to the gram. ?dia=YYYY-MM-DD
 * (default today, Europe/Madrid; before 06:00 yesterday). A failed read throws to
 * src/app/admin/error.tsx.
 */
export default async function DayClosePage({ searchParams }: { searchParams: Promise<{ dia?: string | string[] }> }) {
  const { dia } = await searchParams;
  await requireOwnerPage(typeof dia === "string" && dia !== "" ? `${DAY_CLOSE_PATH}?dia=${encodeURIComponent(dia)}` : DAY_CLOSE_PATH);

  const now = new Date();
  const today = madridToday(now);
  const defaultDay = defaultCloseDay(now);
  const { day, problem } = parseDayParam(dia, today, defaultDay);
  const overrides = await pageFeatureOverrides();
  const view = await loadDayClose(getServiceClient(), day, { openDay: day === today, priceMismatches: isOn(overrides, "price_mismatch"), now, overrides });
  // The day is closed: next, what to buy.
  const buying = isOn(overrides, "tomorrow_buying") ? buyingAfter(day, now) : null;

  return (
    <DayCloseScreen
      view={view}
      today={today}
      defaultDay={defaultDay}
      now={now}
      problem={problem}
      buying={buying}
      switchedOn={(["close_shop", "cash_count"] as const).filter((key) => isOn(overrides, key))}
      links={{ unloading: "/admin/unloading", closing_days: CLOSING_DAYS_HREF, ...(buying ? { buying: buying.href } : {}) }}
    />
  );
}
