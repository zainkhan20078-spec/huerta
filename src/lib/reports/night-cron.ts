import "server-only";
import { z } from "zod";
import { notAuthorized } from "@/lib/auth/auth-error";
import { matchesBearer } from "@/lib/auth/bearer";
import { getBotLocale, renderOwnerText, resolveOwnerChannel, sendOwnerMessage } from "@/lib/bot";
import { AppError } from "@/lib/errors";
import { featureOn, loadFeatureOverrides } from "@/lib/features/server";
import { jsonOk } from "@/lib/http";
import { log } from "@/lib/log";
import { isPublicDemo } from "@/lib/public-demo/config";
import { readRows } from "@/lib/supabase/read";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import { defaultCronDeps, parseCronQuery, readCronSecrets, runCronJob } from "./cron";
import { loadNight } from "./night-data";
import { nightSend, type NightDeps, type NightStore } from "./night-send";
import { composeNight, createNightlyReportJob } from "./nightly-job";

/** nightSend() with the real database and the configured channel, for its two callers. */

const RowSchema = z.array(z.object({ status: z.string(), details: z.unknown() }));

export function nightStore(client: ServiceClient): NightStore {
  return {
    tryStart: (job, date) => callRpc(client, "try_start_cron_run", { p_job_name: job, p_run_date: date }, z.boolean()),
    async finish(job, date, status, details) {
      await callRpc(client, "finish_cron_run", { p_job_name: job, p_run_date: date, p_status: status, p_details: details }, z.unknown());
    },
    async read(job, date) {
      const rows = readRows("cron_runs.one", RowSchema, await client.from("cron_runs").select("status, details").eq("job_name", job).eq("run_date", date));
      return rows.at(0) ?? null;
    },
  };
}

function nightDeps(client: ServiceClient, allowed: NightDeps["allowed"]): NightDeps {
  return {
    now: () => new Date(),
    store: nightStore(client),
    night: async (date) => loadNight(client, date, await loadFeatureOverrides(client)),
    compose: async (night) => composeNight(client, night, await loadFeatureOverrides(client)),
    send: (message) => sendOwnerMessage(message),
    allowed,
  };
}

const switchedOn = async () => !isPublicDemo() && (await featureOn("nightly_report"));

/**
 * After the answer to a closing (after() in the events route), repeats included: the first one may have died before
 * it got here. Nobody waits for it, and it never throws: 22:30 and 04:30 catch what it loses.
 */
export async function nightAfterClosing(shopId: number, day: string): Promise<void> {
  try {
    await nightSend(day, shopId, nightDeps(getServiceClient(), async () => (await switchedOn()) && resolveOwnerChannel() !== null));
  } catch (err) {
    log.error("night.after_closing_failed", { shop_id: shopId, day }, err);
  }
}

/**
 * GET /api/cron/nightly-report. The clock calls it at three UTC times, of which two are 21:30 and 22:30 in Madrid.
 * ?force=1 and ?dry_run=1 are as for every job: they claim nothing and wait for nobody.
 */
export async function runNightlyCron(request: Request): Promise<Response> {
  const now = new Date();
  const secrets = readCronSecrets();
  if (!matchesBearer(request, [secrets.cronSecret, secrets.internalSecret])) throw notAuthorized();
  const { date, force, dryRun } = parseCronQuery(new URL(request.url), now);
  if (force || dryRun) return runCronJob(request, createNightlyReportJob(), defaultCronDeps());

  const base = { job: "nightly-report", date };
  if (!(await switchedOn())) return jsonOk({ ...base, sent: false, skipped: "FEATURE_OFF" });
  const outcome = await nightSend(date, "clock", nightDeps(getServiceClient(), async () => true));
  if ("skipped" in outcome) return jsonOk({ ...base, ...outcome });
  const { delivery } = outcome;
  if (!delivery.delivered) {
    // Both fail the run, so the cron dashboard shows it red instead of a silent 200.
    const details = { ...base, channel: delivery.channel, delivery_error: delivery.error ?? "SEND_FAILED" };
    if (delivery.error === "NOT_CONFIGURED") throw new AppError(503, "NOT_CONFIGURED", "No hay canal del bot configurado: el mensaje no se ha enviado.", details);
    throw new AppError(502, "DELIVERY_FAILED", "No se pudo enviar el mensaje al encargado.", details);
  }
  log.info("cron.sent", { ...base, channel: delivery.channel, forced: false });
  return jsonOk({ ...base, sent: true, channel: delivery.channel, forced: false, ...outcome.payload, text: renderOwnerText(outcome.message, "plain", getBotLocale()) });
}
