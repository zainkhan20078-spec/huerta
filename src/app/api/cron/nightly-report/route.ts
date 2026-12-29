import { route } from "@/lib/http";
import { runNightlyCron } from "@/lib/reports/night-cron";

export const maxDuration = 60;

/**
 * The night's message: when the last shop has closed, between 21:30 and 22:30 Europe/Madrid (src/lib/reports/night-send.ts).
 * Auth: Bearer CRON_SECRET (Vercel Cron) or Bearer INTERNAL_API_SECRET (n8n).
 * Query: ?date=YYYY-MM-DD (default: Madrid today), ?force=1, ?dry_run=1.
 */
export const GET = route("cron/nightly-report", runNightlyCron);
