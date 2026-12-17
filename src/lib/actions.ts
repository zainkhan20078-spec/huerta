import "server-only";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { requireOwner } from "./auth/session";
import type { ActionResult } from "./contracts";
import { describeError } from "./errors";
import { requestId } from "./http";
import { log } from "./log";

/**
 * Server action rhythm (every "use server" export), the same stages as route():
 *
 *   export async function undoUnloading(input: UndoUnloadingInput) {
 *     return action("admin/undoUnloading", "owner", async () => {   // 1 authenticate + 3 authorize
 *       const v = parseInput(UndoUnloadingInputSchema, input);       // 2 parse (src/lib/errors.ts)
 *       const r = await callRpc(getServiceClient(), "delete_unloading_event", {...}, Schema); // 4 call
 *       revalidateAdmin();
 *       return { invoice_line_id: r.invoice_line_id };               // 5 respond
 *     });
 *   }
 *
 * Expected failures are thrown as AppError and come back as { ok: false, error }; actions
 * never throw to the client. Unexpected failures are logged once.
 */

/** "owner": requireOwner() first. "public": no session needed (the PIN login itself). */
export type ActionAccess = "owner" | "public";

export async function action<T>(source: string, access: ActionAccess, run: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    if (access === "owner") await requireOwner();
    return { ok: true, data: await run() };
  } catch (err) {
    // redirect() / notFound() and Next's own control-flow errors must reach the framework.
    unstable_rethrow(err);
    const failure = describeError(err);
    if (failure.unexpected) {
      log.error("action.failed", { action: source, request_id: requestId(await headers()), code: failure.code }, err);
    }
    const error = { code: failure.code, message: failure.message };
    return { ok: false, error: failure.fieldErrors ? { ...error, fieldErrors: failure.fieldErrors } : error };
  }
}
