import { z } from "zod";
import { jsonOk, route } from "@/lib/http";
import { log } from "@/lib/log";
import { DbError, readRows } from "@/lib/supabase/read";
import { getServiceClient } from "@/lib/supabase/server";

/** A healthy database counts the 3 shops well within this. */
const PROBE_TIMEOUT_MS = 2_000;

/**
 * GET /api/health — for uptime monitors and the post-deploy check (docs/OPERATIONS.md).
 * Public: it only tells whether the database answers and which commit is deployed.
 *   200 { status: "ok", db: "up", commit }
 *   503 { status: "degraded", db: "down", commit }
 * Missing Supabase variables answer 503 NOT_CONFIGURED through route(), like every route.
 */
export const GET = route("health", async () => {
  const db = await probeDatabase();
  const commit = process.env.VERCEL_GIT_COMMIT_SHA || null;
  if (db === "up") return jsonOk({ status: "ok", db, commit });
  return jsonOk({ status: "degraded", db, commit }, { status: 503 });
});

/** One head-only count of shops through the service client; "down" when it fails or takes too long. */
async function probeDatabase(): Promise<"up" | "down"> {
  const query = getServiceClient().from("shops").select("id", { count: "exact", head: true }).abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS));
  try {
    readRows("health.shops", z.null(), await query);
    return "up";
  } catch (err) {
    if (!(err instanceof DbError)) throw err;
    log.error("health.db_down", {}, err);
    return "down";
  }
}
