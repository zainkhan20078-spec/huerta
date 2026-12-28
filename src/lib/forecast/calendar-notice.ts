import "server-only";
import { z } from "zod";
import { log } from "../log";
import { isPublicDemo } from "../public-demo/config";
import { readRows } from "../supabase/read";
import type { ServiceClient } from "../supabase/server";
import { formatLongDayEs } from "../time";
import { CALENDAR_NOTICE_DAYS, calendarDaysLeft } from "./calendar-end.mjs";

const LastRow = z.array(z.object({ event_date: z.string() })).max(1);

/**
 * The last day the list of holidays reaches. Null when it cannot be read, because Compra must not
 * fail for this, and in the public demo, whose visitors can do nothing about it.
 */
export async function loadCalendarEnd(client: ServiceClient): Promise<string | null> {
  if (isPublicDemo()) return null;
  try {
    const rows = readRows("calendar_events.last", LastRow, await client.from("calendar_events").select("event_date").order("event_date", { ascending: false }).limit(1));
    return rows[0]?.event_date ?? null;
  } catch (err) {
    log.warn("calendar.end_unknown", {}, err);
    return null;
  }
}

/** One line for the owner while fewer than three months of holidays are known, else null. */
export function calendarNotice(last: string | null, today: string): string | null {
  if (last === null) return null;
  const left = calendarDaysLeft(last, today);
  if (left >= CALENDAR_NOTICE_DAYS) return null;
  const until = `${formatLongDayEs(last)} de ${last.slice(0, 4)}`;
  return left >= 0
    ? `Huerta conoce los festivos hasta el ${until}. Pide a quien la mantiene que añada los siguientes.`
    : `Huerta no conoce los festivos posteriores al ${until}, y la compra no cuenta con ellos. Pide a quien la mantiene que los añada.`;
}
