import { assertShopAccess, requireSession } from "@/lib/auth/session";
import { tillName } from "@/lib/auth/till-name";
import { actorOf } from "@/lib/closing/actor";
import { correctedTime } from "@/lib/closing/clock";
import { CashPreviewRequestSchema } from "@/lib/closing/events";
import { noteTillSeen } from "@/lib/closing/till-seen";
import { CashResultSchema } from "@/lib/closing/types";
import { requireFeatureAt } from "@/lib/features/server";
import { jsonOk, parseBody, route } from "@/lib/http";
import type { Json } from "@/lib/supabase/database.types";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * POST /api/pos/cash-preview — a count as the tablet would send it -> rpc note_cash_preview -> CashResult. "Ver
 * resultado" shows this and no sum of the tablet's own: only the database has every ticket, of every tablet, with its
 * hour. The count is not stored; that it showed a shortage is, for the owner alone. Refused for the days for which the count would be.
 */
export const POST = route("pos/cash-preview", async (request) => {
  const session = await requireSession();
  const { waiting, device_id: claimed, ...event } = await parseBody(request, CashPreviewRequestSchema, "Recuento no válido");
  assertShopAccess(session, event.shop_id);
  const db = getServiceClient();
  await requireFeatureAt("cash_count", event.shop_id, new Date(correctedTime(event.occurred_at, event.sent_at)), db);
  const device_id = await tillName(db, session, claimed);
  if (waiting) await noteTillSeen(db, event.shop_id, device_id, waiting, session.sid);
  return jsonOk(await callRpc(db, "note_cash_preview", { p_event: { ...event, device_id, actor: actorOf(session, event) } as Json }, CashResultSchema));
});
