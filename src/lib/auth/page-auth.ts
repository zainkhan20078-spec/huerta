import "server-only";
import { redirect } from "next/navigation";
import type { ShopId } from "../contracts";
import { loginHref } from "./login-href";
import { AuthError, requireOwner, requireShopAccess, type Session } from "./session";

/**
 * Page gates (defense in depth behind src/proxy.ts). A missing / expired session, or one
 * without access, goes to the PIN screen and comes back to the page. redirect() throws,
 * so it is called outside the try/catch.
 */

/** Owner gate for /admin pages. */
export async function requireOwnerPage(nextPath: string): Promise<void> {
  let denied = false;
  try {
    await requireOwner();
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    denied = true;
  }
  if (denied) redirect(loginHref(nextPath));
}

/** Till gate for /pos/<shopId>: the owner, or staff paired to that shop. */
export async function requireShopPage(shopId: ShopId): Promise<Session> {
  let session: Session | null = null;
  try {
    session = await requireShopAccess(shopId);
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
  }
  if (session === null) redirect(loginHref(`/pos/${shopId}`));
  return session;
}
