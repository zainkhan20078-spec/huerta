import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { CalendarEnd } from "@/components/admin/purchase/CalendarEnd";
import { featureOn } from "@/lib/features/server";
import { calendarNotice, loadCalendarEnd } from "@/lib/forecast/calendar-notice";
import { getServiceClient } from "@/lib/supabase/server";
import { madridToday } from "@/lib/time";

/**
 * "Compra para mañana" switched off in "Funciones": its screen cannot be opened. A layout, so
 * the switch applies to the page in this folder without that page knowing about it. It is
 * not access control: the page checks the owner itself. It also brings the line that tells the
 * owner when the list of holidays runs out.
 */
export default async function TomorrowBuyingLayout({ children }: { children: ReactNode }) {
  await connection(); // decided per request: a 404 must never be built in
  if (!(await featureOn("tomorrow_buying"))) notFound();
  return <CalendarEnd text={calendarNotice(await loadCalendarEnd(getServiceClient()), madridToday())}>{children}</CalendarEnd>;
}
