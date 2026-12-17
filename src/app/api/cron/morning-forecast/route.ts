import { createMorningForecastJob } from "@/lib/forecast/morning-job";
import { route } from "@/lib/http";
import { defaultCronDeps, runCronJob } from "@/lib/reports/cron";

export const maxDuration = 60;

/**
 * Morning smart buying advisor (spec §S5.3), 04:30 Europe/Madrid.
 * Auth: Bearer CRON_SECRET (Vercel Cron) or Bearer INTERNAL_API_SECRET (n8n).
 * Query: ?date=YYYY-MM-DD (default: Madrid today), ?force=1, ?dry_run=1.
 */
export const GET = route("cron/morning-forecast", (request) => runCronJob(request, createMorningForecastJob(), defaultCronDeps()));
