import "server-only";
import { styleKit } from "@/lib/bot/format";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { log } from "@/lib/log";
import type { CronJobDefinition } from "@/lib/reports/cron";
import { loadNight, loadRuns } from "@/lib/reports/night-data";
import { morningBlock, morningLines, type MorningLines } from "@/lib/reports/night-format";
import { daysToTell } from "@/lib/reports/told";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import { addDays } from "@/lib/time";
import { buildPurchase } from "@/lib/purchase/build";
import { loadOddLines, oddSentence, withCounts } from "@/lib/purchase/counts-data";
import { orderDataOf, orderSwitches, withGoods } from "@/lib/purchase/data";
import { casesPhrase } from "@/lib/purchase/words";
import { applyOrder } from "@/lib/purchase/order";
import type { PurchaseView } from "@/lib/purchase/types";
import { adviceFor, gapsOf, type AdviceInputs } from "./advice";
import { readAdvice } from "./data";
import { formatForecastMessage } from "./format";
import { formatOrderMessage } from "./order-message";

/**
 * What the night's message could not say, or said otherwise. The buying advice never waits for it, nor fails with it.
 * Both languages are made: the message's is known only when it is written.
 */
async function lastNightLines(client: ServiceClient, today: string): Promise<{ es: MorningLines; en: MorningLines } | null> {
  try {
    const overrides = await loadFeatureOverrides(client);
    if (!isOn(overrides, "nightly_report") || !isOn(overrides, "close_shop")) return null;
    const days = await Promise.all(daysToTell(await loadRuns(client, today), today).map(async ({ day, told }) => ({ told, night: await loadNight(client, day, overrides) })));
    return { es: morningLines(days, addDays(today, -1), "es"), en: morningLines(days, addDays(today, -1), "en") };
  } catch (err) {
    log.error("morning.last_night_unavailable", { date: today }, err);
    return null;
  }
}

/**
 * His order of `date` as the screen shows it, once he has written something for it; else null, and the
 * message is the calculation's. A failed read fails the job: never half an order.
 */
async function writtenOrder(client: ServiceClient, read: AdviceInputs): Promise<PurchaseView | null> {
  // readAdvice brings the order while "buy_order" is on.
  if (!read.buying || read.buying.order.lines.length === 0) return null;
  const switches = orderSwitches(await loadFeatureOverrides(client));
  if (!switches.writing) return null;
  const overrides = await loadFeatureOverrides(client);
  const view = applyOrder(await withCounts(client, read, await withGoods(client, read, buildPurchase(read), overrides), overrides), orderDataOf(read.buying, read), switches);
  return view.closed === null ? view : null;
}

/**
 * The packaged goods a shop's minimum asks for, after the calculation. His own order's message has them in its list
 * already. A failed read fails the job, as every other.
 */
async function packagedBlock(client: ServiceClient, read: AdviceInputs): Promise<{ es: string[]; en: string[] } | null> {
  const overrides = await loadFeatureOverrides(client);
  if (!isOn(overrides, "packaged_goods")) return null;
  const rows = (await withGoods(client, read, buildPurchase(read), overrides)).rows.filter((r) => r.unit === "unit" && r.crates > 0);
  if (rows.length === 0) return null;
  const cases = rows.reduce((sum, r) => sum + r.crates, 0);
  const lines = rows.map((r) => `• ${r.crates} × ${r.name}. ${r.reason}.`);
  return { es: [`Envasados: ${casesPhrase(0, cases)}`, ...lines], en: [`Packaged goods: ${cases} ${cases === 1 ? "case" : "cases"}`, ...lines] };
}

/**
 * GET /api/cron/morning-forecast job: JSON { date, sent, forecast, gaps } + the owner message. The
 * advice is adviceFor's, the one of /admin/compra: at the same moment both say the same.
 */
export function createMorningForecastJob(getClient: () => ServiceClient = getServiceClient, clock: () => Date = () => new Date()): CronJobDefinition {
  return {
    name: "morning-forecast",
    feature: "buying_advice",
    async compute(date) {
      const [read, lastNight] = await Promise.all([readAdvice(getClient(), date, clock()), lastNightLines(getClient(), date)]);
      const advice = adviceFor(read);
      const forecast = advice.result;
      const gaps = gapsOf(advice);
      const order = await writtenOrder(getClient(), read);
      // His order's message has them in its view already.
      const odd = order || forecast.closed ? [] : (await loadOddLines(getClient(), read, await loadFeatureOverrides(getClient()))).map(oddSentence);
      const goods = order || forecast.closed ? null : await packagedBlock(getClient(), read);
      // While he writes his orders: with no figure, closure, fiesta or last evening to tell, nothing is sent.
      const silent =
        read.usual !== undefined && !order && !goods && !forecast.closed && forecast.products.length === 0 && forecast.closures.length === 0 && gaps.fiestas.length === 0 && !lastNight?.es.lines.length && odd.length === 0;
      return {
        payload: { forecast, gaps: { on_usual_order: gaps.onUsual, stock_unknown: gaps.stockUnknown } },
        silent,
        message: {
          text: (style, locale) => {
            const lines = lastNight?.[locale].lines ?? [];
            const k = styleKit(style);
            const made = order ? formatOrderMessage(order, forecast, { style, locale, gaps }) : formatForecastMessage(forecast, { style, locale, gaps, odd });
            const text = goods ? `${made}\n\n${[k.bold(goods[locale][0]), ...goods[locale].slice(1).map((line) => k.text(line))].join("\n")}` : made;
            return lines.length === 0 ? text : `${text}\n\n${morningBlock(lines, locale, styleKit(style))}`;
          },
        },
        summary: {
          closed: forecast.closed?.event_name ?? null,
          products: forecast.products.length,
          alerts: forecast.alerts.length,
          skipped: forecast.skipped,
          on_usual_order: gaps.onUsual.length,
          stock_unknown: gaps.stockUnknown.length,
          ...(order && { written_order_crates: order.order!.total.crates }),
          // What the owner knows of those evenings from now on.
          ...(lastNight && lastNight.es.lines.length > 0 ? { told: lastNight.es.told } : {}),
        },
      };
    },
  };
}
