import "server-only";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import type { FeatureOverride } from "@/lib/features/resolve";
import type { CronComputation, CronJobDefinition } from "./cron";
import type { Night } from "./night";
import { loadNight } from "./night-data";
import { loadNightlyInputs } from "./nightly-data";
import { formatNightlyReport } from "./nightly-format";
import { buildNightlyReport } from "./nightly-report";

/**
 * The message about an evening: every shop's lines where a shop closes with the tablet, then the products and margins
 * as released. A shop whose sales by product are not known is "s/d" in them, whatever its till says.
 */
export async function composeNight(client: ServiceClient, night: Night, overrides: readonly FeatureOverride[]): Promise<CronComputation> {
  const inputs = await loadNightlyInputs(client, night.date, { priceMismatches: isOn(overrides, "price_mismatch"), overrides, days: night.shops.flatMap((s) => s.day ?? []) });
  const unknown = night.shops.filter((s) => !s.shut && s.day?.state !== "detail").map((s) => s.id);
  const report = { ...buildNightlyReport(night.closes ? { ...inputs, unknownShops: unknown } : inputs), ...(night.closes ? { night } : {}) };
  return {
    payload: { report },
    message: { text: (style, locale) => formatNightlyReport(report, { style, locale }) },
    summary: { products: report.products.length, revenue: report.combined.revenue, gross_margin_eur: report.combined.gross_margin_eur, tickets: report.combined.tickets },
  };
}

/** GET /api/cron/nightly-report, forced or as a dry run: JSON { date, sent, report } + the owner message. */
export function createNightlyReportJob(getClient: () => ServiceClient = getServiceClient): CronJobDefinition {
  return {
    name: "nightly-report",
    feature: "nightly_report",
    async compute(date) {
      const client = getClient();
      const overrides = await loadFeatureOverrides(client);
      return composeNight(client, await loadNight(client, date, overrides), overrides);
    },
  };
}
