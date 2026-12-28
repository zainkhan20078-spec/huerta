import "server-only";
import { z } from "zod";
import { log } from "../log";
import { readRows } from "../supabase/read";
import { getServiceClient } from "../supabase/server";
import { isPublicDemoForDisplay } from "./state";

/**
 * The public demo follows the real holiday calendar, so on a closed day its "today" is empty.
 * The dashboard then says why and shows the last day of trade (src/app/admin/page.tsx).
 */

const EventsSchema = z.array(z.object({ event_name: z.string() }));

/** The name of today's closure in the public demo; null on open days and for a real shop. */
export async function demoClosure(day: string): Promise<string | null> {
  if (!(await isPublicDemoForDisplay())) return null;
  try {
    const query = getServiceClient().from("calendar_events").select("event_name").eq("event_date", day).eq("shops_closed", true).order("event_name").limit(1);
    return readRows("calendar_events.closed", EventsSchema, await query)[0]?.event_name ?? null;
  } catch (err) {
    log.warn("public_demo.closure_unavailable", {}, err);
    return null;
  }
}
