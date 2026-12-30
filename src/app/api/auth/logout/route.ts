import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/session-token";
import { route } from "@/lib/http";

/**
 * POST /api/auth/logout — clears the PIN session and returns to the launcher (303), which clears what the
 * owner's screens left in the browser if the key itself could not (AfterLogout.tsx).
 * Anyone may log out, so there is no session check. The trusted-device cookie stays:
 * it grants no access by itself (ARCHITECTURE.md §5).
 */
export const POST = route("auth/logout", async (request) => {
  const response = NextResponse.redirect(new URL("/?salir", request.url), { status: 303 });
  response.cookies.delete(SESSION_COOKIE);
  return response;
});
