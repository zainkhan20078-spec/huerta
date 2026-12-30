import type { OwnerMessage, OwnerSendResult } from "@/lib/bot";
import type { FeatureKey } from "@/lib/features/registry";
import { buildNight, type Night, type NightRows } from "@/lib/reports/night";
import type { NightDeps } from "@/lib/reports/night-send";
import type { ShopClosing } from "@/lib/day-close/shop-evening";
import type { CashDay } from "@/lib/closing/types";
import { mergedDay } from "@/lib/closing/merge";
import type { ShopDay } from "@/lib/shop-day";
import { at, DAY, info, LIST } from "../../closing/world";
import { EVENING, eveningShopDay } from "../../fixtures/evening";

/** Monday 28 December as the messages see it, from the evening every screen is drawn with. */

export const ALL: readonly FeatureKey[] = ["close_shop", "waste", "shelf_count", "scale_sales", "cash_count"];

export interface ShopNight {
  closedAt?: string | null;
  day?: Partial<ShopDay>;
  /** In cents; null = the drawer was not counted. */
  drawer?: number | null;
  bizum?: boolean;
  waste?: number;
  counted?: number;
  actor?: "staff" | "owner";
  /** What its drawer came to, one after the other (cash_days). */
  history?: CashDay["history"];
  closing?: Partial<ShopClosing>;
}

export function closingOf(shop: 1 | 2 | 3, o: ShopNight = {}, date = DAY): ShopClosing {
  const i = shop - 1;
  const { closedAt = at(EVENING.closedAt[i], date), drawer = EVENING.drawer[i], bizum = true, waste = 0, counted = shop === 3 ? 6 : 8 } = o;
  return {
    ...mergedDay(info(), date, []),
    state: shop === 3 ? "total" : "detail",
    finished_at: closedAt,
    count_list: LIST,
    to_count: 8,
    counted: LIST.slice(0, counted).map((product_id) => ({ product_id, grams: 9000, units: null, quarters: 2, counted_at: at("20:47", date) })),
    waste: waste === 0 ? [] : [{ event_id: LIST[0], product_id: LIST[0], grams: waste, units: null, at: at("20:24", date), entry: "typed", voided_at: null }],
    booking: shop === 3 ? { id: LIST[1], day_from: date, day_to: date, has_products: false, made_at: at("21:12", date), takings: 592.4, earlier: [], scales: [] } : null,
    cash:
      drawer === null
        ? { status: "none", cash_in: 0, cash_out: 0 }
        : {
            status: !bizum ? "unknown" : Math.abs(drawer) <= 100 ? "ok" : drawer < 0 ? "short" : "over", missing: bizum ? [] : ["bizum"], previous_day: null, opening_float: 100, takings: 1, takings_from: "till", card_total: 1,
            bizum_total: null, cash_out: 0, cash_in: 0, expected: null, counted: 100, difference: bizum ? drawer / 100 : null, float_left: 100, after_count: null, without_bizum: null, unsent_sales: 0, counted_at: at("21:08", date), count_id: LIST[2], versions: 1,
          },
    tickets: { count: shop === 3 ? 0 : 80, total: 0, bizum: 0 },
    shop_id: shop, opening: "open", till_on: shop !== 3,
    ...o.closing,
  };
}

export function night(shops: Partial<Record<1 | 2 | 3, ShopNight>> = {}, more: { date?: string; on?: NightRows["on"] } = {}): Night {
  const { date = DAY, on = (key) => ALL.includes(key) } = more;
  const ids = [1, 2, 3] as const;
  return buildNight({
    date,
    shops: ids.map((id) => ({ id, name: `Tienda ${id}` })),
    overview: ids.map((id) => closingOf(id, shops[id], date)),
    days: ids.map((id) => eveningShopDay(id, date, shops[id]?.day)),
    finishes: ids.map((shop_id) => ({ shop_id, actor: shops[shop_id]?.actor ?? "staff" })),
    nameOf: () => "Tomate Daniela",
    histories: new Map(ids.map((id) => [id, shops[id]?.history ?? []])),
    on,
  });
}

/** A shop on its scale that has not closed: nothing typed, nothing counted. */
export const NOTHING: ShopNight = { closedAt: null, drawer: null, counted: 0, day: { state: "missing", revenue: null, tickets: null, booking_id: null, covers_from: null, covers_to: null }, closing: { booking: null, state: "missing", tickets: { count: 0, total: 0, bizum: 0 } } };

/** The database's side of a night, without a database: the claims of cron_runs and what each send said. */
export class NightWorld {
  readonly runs = new Map<string, { status: string; details: unknown }>();
  readonly sent: string[] = [];
  time = at("21:30");
  fails = 0;
  constructor(public current: () => Night) {}
  readonly deps: NightDeps = {
    now: () => new Date(this.time),
    allowed: async () => true,
    night: async () => this.current(),
    compose: async (n) => ({ message: { text: `night ${n.shops.map((s) => (s.open ? "-" : s.id)).join("")}` }, summary: {}, payload: {} }),
    send: async (message: OwnerMessage): Promise<OwnerSendResult> => {
      if (this.fails > 0) {
        this.fails -= 1;
        return { delivered: false, channel: "telegram", messageRef: null, error: "SEND_FAILED" };
      }
      this.sent.push(typeof message.text === "string" ? message.text : message.text("plain", "es").split("\n")[0]);
      return { delivered: true, channel: "telegram", messageRef: "1:1" };
    },
    store: {
      tryStart: async (job) => {
        const row = this.runs.get(job);
        if (row && row.status !== "error") return false;
        this.runs.set(job, { status: "running", details: null });
        return true;
      },
      finish: async (job, _date, status, details) => void this.runs.set(job, { status, details }),
      read: async (job) => this.runs.get(job) ?? null,
    },
  };
}
