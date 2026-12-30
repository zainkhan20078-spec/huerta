import { after } from "next/server";
import { assertShopAccess, requireSession } from "@/lib/auth/session";
import { tillName } from "@/lib/auth/till-name";
import { actorOf } from "@/lib/closing/actor";
import { correctedTime } from "@/lib/closing/clock";
import { eventFeature, TillEventAnswerSchema, TillEventRequestSchema } from "@/lib/closing/events";
import { noteTillSeen } from "@/lib/closing/till-seen";
import { requireFeatureAt } from "@/lib/features/server";
import { jsonOk, parseBody, route } from "@/lib/http";
import { nightAfterClosing } from "@/lib/reports/night-cron";
import type { Json } from "@/lib/supabase/database.types";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/** The night's message may go out after the answer. */
export const maxDuration = 60;

/**
 * POST /api/pos/events — one entry of the tablet's outbox (waste, a count, a scale total, the drawer, prices
 * put in the scales, "Terminar") -> rpc submit_till_event -> TillEventAnswer (200; duplicate: true when the
 * entry was here already). Whether its switch was on is judged by when it was made, not by when it arrives.
 */
export const POST = route("pos/events", async (request) => {
  const session = await requireSession();
  const { waiting, device_id: claimed, ...event } = await parseBody(request, TillEventRequestSchema, "Apunte no válido");
  assertShopAccess(session, event.shop_id);
  const db = getServiceClient();
  await requireFeatureAt(eventFeature(event), event.shop_id, new Date(correctedTime(event.occurred_at, event.sent_at)), db);
  const device_id = await tillName(db, session, claimed);
  // Before the count: from its first moment the drawer knows what this tablet still has.
  if (waiting) await noteTillSeen(db, event.shop_id, device_id, waiting, session.sid);
  // The database puts the times right itself. Who is asking comes from the session, and which tablet from its cookie.
  const answer = await callRpc(db, "submit_till_event", { p_event: { ...event, device_id, actor: actorOf(session, event) } as Json }, TillEventAnswerSchema);
  // The last shop to close sends the night's message. The tablet does not wait for it.
  if (event.kind === "day_finish") after(() => nightAfterClosing(event.shop_id, event.day));
  return jsonOk(answer);
});
