import "server-only";
import { z } from "zod";
import { isPublicDemo } from "@/lib/public-demo/config";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { getTrustedDevice, setTrustedDeviceCookie } from "./session";
import type { Session } from "./session-token";

/**
 * What the browser of this request is called as a till (sales.device_id, till_devices): from its signed cookie, never from
 * what the request says (decision 98). Whoever could choose his name could speak for a tablet that is switched off.
 *
 * `claimed`, the name in the request, counts once: for a browser paired before names were the server's. It keeps the name it
 * had, so that the drawer goes on knowing it and what waits in its queue is still its own. A tab from before the update and one
 * after it say the same name, and get the same.
 */

/** A browser that enters the PIN for the first time. */
export const newTill = (deviceId: string) => ({ deviceId, name: `pos-${deviceId}` });

export async function tillName(db: ServiceClient, session: Session, claimed: string | undefined): Promise<string> {
  const device = await getTrustedDevice();
  if (device?.name !== undefined) return device.name;
  // Its cookie is gone and its session is not: the session's id is as good, and the same for two requests at once.
  const till = newTill(device?.deviceId ?? session.sid);
  // Nobody has a second tablet there.
  if (isPublicDemo()) return till.name;
  if (device === null) {
    await setTrustedDeviceCookie({ ...till, scope: session.role });
    return till.name;
  }
  const name = await callRpc(db, "claim_till_name", { p_did: device.deviceId, p_name: claimed ?? "" }, z.string());
  // A request that said no name settles nothing: the next one may.
  if (claimed !== undefined || name !== till.name) await setTrustedDeviceCookie({ ...device, name });
  return name;
}
