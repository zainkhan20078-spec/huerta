import type { Metadata } from "next";
import { DayCloseScreen } from "@/components/admin/day-close/DayCloseScreen";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { CLOSING_DAYS_HREF } from "@/lib/closing-days";
import { ShopIdSchema } from "@/lib/contracts";
import { loadDayClose } from "@/lib/day-close/data";
import { loadEvenings } from "@/lib/day-close/evenings-data";
import { shopEvening } from "@/lib/day-close/shop-evening";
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
export default async function DayClosePage({ searchParams }: { searchParams: Promise<{ dia?: string | string[]; tienda?: string | string[] }> }) {
  const { dia, tienda } = await searchParams;
  await requireOwnerPage(typeof dia === "string" && dia !== "" ? `${DAY_CLOSE_PATH}?dia=${encodeURIComponent(dia)}` : DAY_CLOSE_PATH);

  const now = new Date();
  const today = madridToday(now);
  const defaultDay = defaultCloseDay(now);
  const { day, problem } = parseDayParam(dia, today, defaultDay);
  const overrides = await pageFeatureOverrides();
  const client = getServiceClient();
  const [dayView, evenings] = await Promise.all([
    loadDayClose(client, day, { openDay: day === today, priceMismatches: isOn(overrides, "price_mismatch"), now, overrides }),
    loadEvenings(client, day),
  ]);
  const view = { ...dayView, closings: evenings?.closings };
  const shopEvenings = (evenings?.closings ?? []).map((closing) =>
    shopEvening(closing, {
      now,
      shopName: view.shops.find((s) => s.id === closing.shop_id)?.name ?? "",
      nameOf: (id) => evenings?.names.get(id) ?? "Producto",
      counts: evenings?.counts,
      versions: view.drawer?.[view.shops.findIndex((s) => s.id === closing.shop_id)]?.counts,
      on: (key) => isOn(overrides, key, ShopIdSchema.parse(closing.shop_id)),
    }),
  );
  // The day is closed: next, what to buy.
  const buying = isOn(overrides, "tomorrow_buying") ? buyingAfter(day, now) : null;

  return (
    <DayCloseScreen
      view={view}
      today={today}
      defaultDay={defaultDay}
      now={now}
      problem={problem}
      shopEvenings={shopEvenings}
      openShop={ShopIdSchema.safeParse(Number(tienda)).data ?? null}
      buying={buying}
      switchedOn={(["close_shop", "cash_count"] as const).filter((key) => isOn(overrides, key))}
      links={{ unloading: "/admin/unloading", closing_days: CLOSING_DAYS_HREF, ...(buying ? { buying: buying.href } : {}) }}
    />
  );
}
