import { createMorningForecastJob } from "@/lib/forecast/morning-job";
import { jsonOk, route } from "@/lib/http";
import { isPublicDemo } from "@/lib/public-demo/state";
import { defaultCronDeps, runCronJob } from "@/lib/reports/cron";

export const maxDuration = 60;

/**
 * Morning smart buying advisor (spec §S5.3), 04:30 Europe/Madrid.
 * Auth: Bearer CRON_SECRET (Vercel Cron) or Bearer INTERNAL_API_SECRET (n8n).
 * Query: ?date=YYYY-MM-DD (default: Madrid today), ?force=1, ?dry_run=1.
 */
export const GET = route("cron/morning-forecast", async (request) => {
  // vercel.json schedules these on every project; the public demo sends nothing.
  if (await isPublicDemo()) return jsonOk({ sent: false, skipped: "PUBLIC_DEMO" });
  return runCronJob(request, createMorningForecastJob(), defaultCronDeps());
});
