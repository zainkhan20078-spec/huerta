import type { Session } from "@/lib/auth/session-token";
import type { TillEventRequest } from "./events";

/**
 * Who an entry is of, for the database: the session that sends it, never what the entry claims.
 *
 * An answer about a tablet that does not answer is stricter, because the owner's binds the shop (decision 93). One that the
 * shop gave may wait in this browser until he logs in, and be sent with his session. No hour tells the two apart: a tablet's
 * clock can be moved. So it is his only if it brings the id of this very session, which only a page drawn in it has and
 * which did not exist before he logged in. Without it, it is the shop's.
 */
export function actorOf(session: Session, event: Pick<TillEventRequest, "kind" | "payload">): Session["role"] {
  if (session.role !== "owner" || event.kind !== "cash_count" || !("others_used" in event.payload) || event.payload.others_used === undefined) return session.role;
  return event.payload.answered_in === session.sid ? "owner" : "staff";
}
