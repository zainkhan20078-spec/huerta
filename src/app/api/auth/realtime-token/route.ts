import { SignJWT } from "jose";
import { requireSession } from "@/lib/auth/session";
import { getSupabaseJwtSecret } from "@/lib/env";
import { jsonError, jsonOk, route } from "@/lib/http";

const TOKEN_TTL_SECONDS = 60 * 60;

/**
 * GET /api/auth/realtime-token — a short-lived Supabase-compatible JWT for the browser
 * realtime client. Claims: role=authenticated (Postgres role), app_role=owner|staff, shop_id.
 * RLS policies (ARCHITECTURE.md §3.8) grant SELECT on realtime tables to these claims only.
 * 501 when SUPABASE_JWT_SECRET is unset: a deliberate setup, the tills then poll.
 */
export const GET = route("auth/realtime-token", async () => {
  const session = await requireSession();
  const secret = getSupabaseJwtSecret();
  if (!secret) return jsonError(501, "REALTIME_NOT_CONFIGURED", "Realtime no configurado (SUPABASE_JWT_SECRET).");

  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + TOKEN_TTL_SECONDS;
  const token = await new SignJWT({
    role: "authenticated",
    app_role: session.role,
    shop_id: session.role === "staff" ? session.shopId : null,
    session_id: session.sid,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(session.sid)
    .setAudience("authenticated")
    .setIssuedAt(now)
    .setExpirationTime(expiresAt)
    .sign(new TextEncoder().encode(secret));

  return jsonOk({ token, expires_at: expiresAt });
});
