import { OWNER_SESSION_TTL_SECONDS, type Session } from "@/lib/auth/session-token";
import { correctedTime } from "./clock";
import type { TillEventRequest } from "./events";

/**
 * Who an entry is of, for the database: the session that sends it, never what the entry claims.
 *
 * An answer about a tablet that does not answer is the exception, because the owner's binds the shop (decision 93): one
 * that was said before he logged in waited in this browser's outbox and is the shop's, though it is sent with his session.
 */
export function actorOf(session: Session, event: Pick<TillEventRequest, "kind" | "payload" | "occurred_at" | "sent_at">, now: Date = new Date()): Session["role"] {
  if (session.role !== "owner" || event.kind !== "cash_count" || !("others_used" in event.payload) || event.payload.others_used === undefined) return session.role;
  const said = Date.parse(correctedTime(event.payload.others_at ?? event.occurred_at, event.sent_at, now));
  return said >= (session.exp - OWNER_SESSION_TTL_SECONDS) * 1000 ? "owner" : "staff";
}
