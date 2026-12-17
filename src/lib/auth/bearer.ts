import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Shared-secret checks for machine callers (Vercel Cron, n8n, bot webhooks). Pure: no
 * server-only import, so src/proxy.ts can use it too.
 */

/** Constant-time string comparison (hashes first so lengths never leak). */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}

/** The token of an `Authorization: Bearer <token>` header, or null. */
export function bearerToken(request: Request): string | null {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
  return match ? match[1].trim() : null;
}

/**
 * True when the Bearer token equals one of the configured secrets (null = not configured).
 * Every secret is compared, so the timing does not reveal which one matched.
 */
export function matchesBearer(request: Request, secrets: ReadonlyArray<string | null>): boolean {
  const token = bearerToken(request);
  if (token === null) return false;
  let matched = false;
  for (const secret of secrets) {
    if (secret !== null && safeEqual(token, secret)) matched = true;
  }
  return matched;
}
