import { NextResponse, type NextRequest } from "next/server";
import { ownerOnly, sessionExpired, type AuthError } from "@/lib/auth/auth-error";
import { matchesBearer } from "@/lib/auth/bearer";
import { loginHref } from "@/lib/auth/login-href";
import { SESSION_COOKIE, shopIdFromPosPath, verifySessionToken } from "@/lib/auth/session-token";
import { getAuthSecret, getInternalApiSecret } from "@/lib/env";
import { describeError } from "@/lib/errors";
import { jsonError, withNoStore } from "@/lib/http";
import { log } from "@/lib/log";

/**
 * Optimistic access gate (Next.js 16 `proxy`, Node.js runtime). Every route handler,
 * server action and page re-checks authorization itself (defense in depth): this only
 * keeps unauthenticated traffic away early, with the same codes and messages.
 *
 *  /admin/*, /api/ai/*,
 *  /api/admin/*               -> owner session
 *  /pos/<1|2|3>/*             -> owner, or staff paired to that shop
 *  /pos/<anything else>       -> 404 with the not-found page, whoever asks
 *  /api/pos/*                 -> any valid session (shop checked in the handler)
 *  /api/notifications/*       -> any valid session, or Bearer INTERNAL_API_SECRET
 *
 * Not gated here (they authenticate themselves): /api/webhooks/* (provider signatures),
 * /api/cron/* (Bearer CRON_SECRET), /api/auth/*, /login.
 */

function isApi(pathname: string): boolean {
  return pathname.startsWith("/api/");
}

/** API callers get the JSON error; pages go to the PIN screen and come back afterwards. */
function deny(request: NextRequest, denial: AuthError): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (isApi(pathname)) return withNoStore(jsonError(denial.status, denial.code, denial.message));
  return NextResponse.redirect(new URL(loginHref(`${pathname}${search}`), request.url));
}

/** Next's built-in not-found route: renders src/app/not-found.tsx with a 404 status. */
const NOT_FOUND_ROUTE = "/_not-found";

/**
 * A real 404 for a till that does not exist. The page's own notFound() comes too late:
 * the till's loading.tsx has already started streaming with a 200 by then (Next docs,
 * file-conventions/loading.md "Status codes": check the slug in Proxy and rewrite it to
 * a not-found route).
 */
function rewriteToNotFound(request: NextRequest): NextResponse {
  return NextResponse.rewrite(new URL(NOT_FOUND_ROUTE, request.url));
}

async function gate(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value, getAuthSecret());

  if (pathname.startsWith("/admin") || pathname.startsWith("/api/ai/") || pathname.startsWith("/api/admin/")) {
    if (!session) return deny(request, sessionExpired());
    if (session.role !== "owner") return deny(request, ownerOnly());
    return NextResponse.next();
  }

  if (pathname.startsWith("/pos/")) {
    const shopId = shopIdFromPosPath(pathname);
    if (shopId === null) return rewriteToNotFound(request);
    if (!session || (session.role === "staff" && session.shopId !== shopId)) return deny(request, sessionExpired());
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/pos/")) {
    if (!session) return deny(request, sessionExpired());
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/notifications/")) {
    if (session || matchesBearer(request, [getInternalApiSecret()])) return NextResponse.next();
    return deny(request, sessionExpired());
  }

  return NextResponse.next();
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  try {
    return await gate(request);
  } catch (err) {
    // Fail closed: without a valid AUTH_SECRET (ConfigError) no session can be trusted.
    const failure = describeError(err);
    log.error("proxy.failed", { path: request.nextUrl.pathname, code: failure.code }, err);
    if (isApi(request.nextUrl.pathname)) return withNoStore(jsonError(failure.status, failure.code, failure.message));
    return new NextResponse(failure.message, { status: failure.status });
  }
}

export const config = {
  matcher: ["/admin/:path*", "/pos/:path*", "/api/ai/:path*", "/api/admin/:path*", "/api/pos/:path*", "/api/notifications/:path*"],
};
