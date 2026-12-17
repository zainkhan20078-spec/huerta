import "server-only";
import { getInternalApiSecret } from "../env";
import { matchesBearer } from "./bearer";

/** True when the request carries `Authorization: Bearer <INTERNAL_API_SECRET>` (n8n / machine callers). */
export function isInternalCaller(request: Request): boolean {
  return matchesBearer(request, [getInternalApiSecret()]);
}
