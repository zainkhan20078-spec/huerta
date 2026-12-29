import { z } from "zod";
import { assertShopAccess, requireOwner, requireSession, type Session } from "@/lib/auth/session";
import { tillName } from "@/lib/auth/till-name";
import { WaitingSchema } from "@/lib/closing/events";
import { noteTillSeen } from "@/lib/closing/till-seen";
import { ShopIdSchema, type ShopId } from "@/lib/contracts";
import { jsonOk, route } from "@/lib/http";
import { log } from "@/lib/log";
import { loadPosInventory, loadTillPoll } from "@/lib/pos/queries";
import { PosInventoryResponseSchema } from "@/lib/pos/schemas";
import { TillPollResponseSchema } from "@/lib/pos/till-poll";
import { getServiceClient } from "@/lib/supabase/server";

/** What the tablet says of itself (EntryOutbox.pollWords). Unreadable or absent, it is only not noted. */
const WordsSchema = z.object({
  /** Counts only for a browser that has no name from the server yet (tillName). */
  device: z.string().trim().min(1).max(64).optional().catch(undefined),
  as_of: WaitingSchema.shape.as_of,
  waiting: z.string().max(1000).transform((days) => (days === "" ? [] : days.split(","))).pipe(WaitingSchema.shape.days),
});

async function heard(session: Session, shop: ShopId, { device, as_of, waiting }: z.output<typeof WordsSchema>): Promise<void> {
  const db = getServiceClient();
  await noteTillSeen(db, shop, await tillName(db, session, device), { as_of, days: waiting }, session.sid);
}

/** ?v=2&shop=N, and &day=YYYY-MM-DD for the owner. Anything else is a page opened before the update. */
const TillQuerySchema = z.object({ v: z.literal("2"), shop: ShopIdSchema, day: z.iso.date().optional() });

/**
 * GET /api/pos/inventory — polling fallback / reconciliation snapshot for the tills:
 * active products, per-shop stock with the ledger watermark (one MVCC snapshot via
 * rpc inventory_snapshot) and the transfers visible to this session. Any session may
 * read it (no body; the visible transfers are filtered by the session itself).
 *
 * A till also says up to when it has sent everything (rpc till_seen): the drawer has no verdict while another tablet
 * may have something. Noted before the closing is read, so that the answer knows it.
 *
 * With ?v=2&shop=N it also brings that shop's closing, the server's time and the goods
 * sold by unit: only for a session that may work in that shop. With &day the closing is that day's: only for the owner.
 */
export const GET = route("pos/inventory", async (request) => {
  const session = await requireSession();
  const asked = Object.fromEntries(new URL(request.url).searchParams);
  const query = TillQuerySchema.safeParse(asked);
  if (!query.success) return jsonOk(PosInventoryResponseSchema.parse(await loadPosInventory(getServiceClient(), session, new Date())));
  assertShopAccess(session, query.data.shop);
  if (query.data.day !== undefined) await requireOwner();
  const words = WordsSchema.safeParse(asked);
  if (words.success) await heard(session, query.data.shop, words.data).catch((err: unknown) => log.warn("pos.poll.not_noted", {}, err));
  return jsonOk(TillPollResponseSchema.parse(await loadTillPoll(getServiceClient(), session, query.data.shop, new Date(), query.data.day)));
});
