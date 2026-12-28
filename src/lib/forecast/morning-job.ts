import "server-only";
import type { CronJobDefinition } from "@/lib/reports/cron";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import { computeForecast } from "./advisor";
import { loadForecastInputs } from "./data";
import { formatForecastMessage } from "./format";

/** GET /api/cron/morning-forecast job: JSON { date, sent, forecast } + the owner message. */
export function createMorningForecastJob(getClient: () => ServiceClient = getServiceClient): CronJobDefinition {
  return {
    name: "morning-forecast",
    feature: "buying_advice",
    async compute(date) {
      const { rows, events } = await loadForecastInputs(getClient(), date);
      const forecast = computeForecast(date, rows, events);
      return {
        payload: { forecast },
        message: { text: (style, locale) => formatForecastMessage(forecast, { style, locale }) },
        summary: {
          closed: forecast.closed?.event_name ?? null,
          products: forecast.products.length,
          alerts: forecast.alerts.length,
          skipped: forecast.skipped,
        },
      };
    },
  };
}
