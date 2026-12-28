import { jsonOk, route } from "@/lib/http";
import { isPublicDemo } from "@/lib/public-demo/state";
import { defaultCronDeps, runCronJob } from "@/lib/reports/cron";
import { createNightlyReportJob } from "@/lib/reports/nightly-job";

export const maxDuration = 60;

/**
 * Nightly gram-by-gram closing report (spec §S5.2), 21:30 Europe/Madrid.
 * Auth: Bearer CRON_SECRET (Vercel Cron) or Bearer INTERNAL_API_SECRET (n8n).
 * Query: ?date=YYYY-MM-DD (default: Madrid today), ?force=1, ?dry_run=1.
 */
export const GET = route("cron/nightly-report", async (request) => {
  // vercel.json schedules these on every project; the public demo sends nothing.
  if (await isPublicDemo()) return jsonOk({ sent: false, skipped: "PUBLIC_DEMO" });
  return runCronJob(request, createNightlyReportJob(), defaultCronDeps());
});
