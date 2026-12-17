import { route } from "@/lib/http";
import { defaultCronDeps, runCronJob } from "@/lib/reports/cron";
import { createNightlyReportJob } from "@/lib/reports/nightly-job";

export const maxDuration = 60;

/**
 * Nightly gram-by-gram closing report (spec §S5.2), 21:30 Europe/Madrid.
 * Auth: Bearer CRON_SECRET (Vercel Cron) or Bearer INTERNAL_API_SECRET (n8n).
 * Query: ?date=YYYY-MM-DD (default: Madrid today), ?force=1, ?dry_run=1.
 */
export const GET = route("cron/nightly-report", (request) => runCronJob(request, createNightlyReportJob(), defaultCronDeps()));
