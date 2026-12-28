import "server-only";
import type { CronJobDefinition } from "@/lib/reports/cron";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import { adviceFor, gapsOf } from "./advice";
import { readAdvice } from "./data";
import { formatForecastMessage } from "./format";

/**
 * GET /api/cron/morning-forecast job: JSON { date, sent, forecast, gaps } + the owner message. The
 * advice is adviceFor's, the one of /admin/compra: at the same moment both say the same.
 */
export function createMorningForecastJob(getClient: () => ServiceClient = getServiceClient, clock: () => Date = () => new Date()): CronJobDefinition {
  return {
    name: "morning-forecast",
    feature: "buying_advice",
    async compute(date) {
      const advice = adviceFor(await readAdvice(getClient(), date, clock()));
      const forecast = advice.result;
      const gaps = gapsOf(advice);
      return {
        payload: { forecast, gaps: { on_usual_order: gaps.onUsual, stock_unknown: gaps.stockUnknown } },
        message: { text: (style, locale) => formatForecastMessage(forecast, { style, locale, gaps }) },
        summary: {
          closed: forecast.closed?.event_name ?? null,
          products: forecast.products.length,
          alerts: forecast.alerts.length,
          skipped: forecast.skipped,
          on_usual_order: gaps.onUsual.length,
          stock_unknown: gaps.stockUnknown.length,
        },
      };
    },
  };
}
