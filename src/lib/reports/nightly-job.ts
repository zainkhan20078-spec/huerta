import "server-only";
import { featureOn } from "@/lib/features/server";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import type { CronJobDefinition } from "./cron";
import { loadNightlyInputs } from "./nightly-data";
import { formatNightlyReport } from "./nightly-format";
import { buildNightlyReport } from "./nightly-report";

/** GET /api/cron/nightly-report job: JSON { date, sent, report } + the owner message. */
export function createNightlyReportJob(getClient: () => ServiceClient = getServiceClient): CronJobDefinition {
  return {
    name: "nightly-report",
    feature: "nightly_report",
    async compute(date) {
      const report = buildNightlyReport(await loadNightlyInputs(getClient(), date, { priceMismatches: await featureOn("price_mismatch") }));
      return {
        payload: { report },
        message: { text: (style, locale) => formatNightlyReport(report, { style, locale }) },
        summary: {
          products: report.products.length,
          revenue: report.combined.revenue,
          gross_margin_eur: report.combined.gross_margin_eur,
          tickets: report.combined.tickets,
        },
      };
    },
  };
}
