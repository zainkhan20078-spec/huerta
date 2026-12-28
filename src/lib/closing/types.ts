import { z } from "zod";
import { ShopDaySchema } from "@/lib/shop-day";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import type { TillEvent } from "./events";

/**
 * What the closing screens show: a shop's evening as the database has it. The tablet receives
 * ClosingInfo with its normal stock poll, so the screens open without a network; the owner
 * reads every shop at once (rpc closing_overview). Client-safe.
 *
 * null always means "nobody said" or "not known". No field here is 0 for a missing figure.
 */

export const CASH_MISSING = ["opening_float", "card", "bizum", "takings", "takings_of_one_day", "unsent_sales", "previous_count"] as const;
export type CashMissing = (typeof CASH_MISSING)[number];

/** jsonb of private.cash_result(): the only place the drawer is worked out. */
export const CashResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("none"), cash_in: DbNum, cash_out: DbNum }),
  z.object({
    /** ok: within 1,00 €. unknown: `missing` says why there is no verdict. */
    status: z.enum(["unknown", "ok", "short", "over"]),
    missing: z.array(z.enum(CASH_MISSING)),
    /** The opening day before, when it has no count. */
    previous_day: z.string().nullable(),
    opening_float: DbNum.nullable(),
    takings: DbNum.nullable(),
    takings_from: z.enum(["till", "scale", "both", "typed"]).nullable(),
    card_total: DbNum.nullable(),
    bizum_total: DbNum.nullable(),
    cash_out: DbNum,
    cash_in: DbNum,
    expected: DbNum.nullable(),
    counted: DbNum,
    /** counted − expected: negative = "Faltan". */
    difference: DbNum.nullable(),
    float_left: DbNum.nullable(),
    unsent_sales: DbInt,
    counted_at: z.string(),
    count_id: DbId,
    /** How often the drawer was counted that day: the last count stands. */
    versions: DbInt,
  }),
]);
export type CashResult = z.infer<typeof CashResultSchema>;

/** One day of rpc cash_days(): the owner's month of one drawer. */
export const CashDaysSchema = z.array(
  z.intersection(
    CashResultSchema,
    z.object({
      day: z.string(),
      opening: ShopDaySchema.shape.opening,
      closed: z.boolean(),
      /** What the owner took out ("Para el encargado"). */
      withdrawn: DbNum,
    }),
  ),
);
export type CashDay = z.infer<typeof CashDaysSchema>[number];

export const CashMovementSchema = z.object({
  id: DbId,
  direction: z.enum(["in", "out"]),
  reason: z.string(),
  amount: DbNum,
  /** The movement this one takes back. */
  cancels: DbId.nullable(),
});
export type CashMovement = z.infer<typeof CashMovementSchema>;

export const ClosingDaySchema = z.object({
  day: z.string(),
  state: ShopDaySchema.shape.state,
  finished_at: z.string().nullable(),
  waste_done: z.boolean(),
  /** The products of "Qué queda", fixed by the first count of that closing; null before it. */
  count_list: z.array(DbId).nullable(),
  counted: z.array(DbId),
  /** Entries taken back are gone. */
  waste: z.array(z.object({ event_id: DbId, product_id: DbId, grams: DbInt.nullable(), units: DbInt.nullable() })),
  booking: z
    .object({
      id: DbId,
      day_from: z.string(),
      has_products: z.boolean(),
      takings: DbNum.nullable(),
      scales: z.array(
        z.object({
          scale_no: DbInt,
          unused: z.boolean(),
          printed_total: DbNum.nullable(),
          was_reset: z.boolean().nullable(),
          deducts_day: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
  cash: CashResultSchema,
  movements: z.array(CashMovementSchema),
  tickets: z.object({ count: DbInt, total: DbNum, bizum: DbNum }),
});
export type ClosingDay = z.infer<typeof ClosingDaySchema>;

export const ScaleTotalSchema = z.object({
  day: z.string(),
  day_from: z.string(),
  scale_no: DbInt,
  unused: z.boolean(),
  printed_total: DbNum.nullable(),
  was_reset: z.boolean().nullable(),
  /** The day's money: the printed total less what it still held. */
  takings: DbNum.nullable(),
});
export type ScaleTotal = z.infer<typeof ScaleTotalSchema>;

export const ChangedPriceSchema = z.object({
  product_id: DbId,
  name: z.string(),
  /** The scale's code, once somebody has linked it. */
  code: z.string().nullable(),
  price_per_kg: DbNum.nullable(),
  unit_price: DbNum.nullable(),
  offer_units: DbInt.nullable(),
  offer_price: DbNum.nullable(),
  /** The prices of this shop's last confirmation; all null when the product is new to it. */
  old_price_per_kg: DbNum.nullable(),
  old_unit_price: DbNum.nullable(),
  old_offer_units: DbInt.nullable(),
  old_offer_price: DbNum.nullable(),
  changed_at: z.string().nullable(),
});
export type ChangedPrice = z.infer<typeof ChangedPriceSchema>;

/** `closing` of rpc till_snapshot(p_shop_id): one shop, no costs, no margins, no other shop. */
export const ClosingInfoSchema = z.object({
  today: z.string(),
  /** The shop's opening day before today: the other day staff may still finish. */
  previous_day: z.string(),
  opening_days_set: z.boolean(),
  /** previous_day, then today. */
  days: z.tuple([ClosingDaySchema, ClosingDaySchema]),
  /** At most 8. Used until count_list is fixed. */
  count_candidates: z.array(DbId),
  /** Crates left in the shop whose price is not published yet: on the shelf, not in the stock. */
  waiting: z.array(z.object({ product_id: DbId, quantity: DbInt })),
  /** What was left in the drawer last time; null the first day ever. */
  float: z.object({ amount: DbNum, day: z.string() }).nullable(),
  /** The last 30 days, newest first. */
  scale_totals: z.array(ScaleTotalSchema),
  /** null = this shop never confirmed any: every price is new. [] where the till sells. */
  prices: z.array(ChangedPriceSchema).nullable(),
});
export type ClosingInfo = z.infer<typeof ClosingInfoSchema>;

/** jsonb of rpc closing_overview(p_day). */
export const ClosingOverviewSchema = z.object({
  day: z.string(),
  shops: z.array(ClosingDaySchema.extend({ shop_id: DbInt, opening: ShopDaySchema.shape.opening, till_on: z.boolean() })),
});
export type ClosingOverview = z.infer<typeof ClosingOverviewSchema>;

/**
 * One row of rpc day_counts(from, to): a shelf count, for the owner. "Sin confirmar" is late, or doubtful and not
 * asked; "Confirmado en la tienda" is doubtful and asked. Staff never receive any of the three.
 */
export const DayCountSchema = z.object({
  count_id: DbId,
  shop_id: DbInt,
  product_id: DbId,
  /** The closing's day, or the day it was counted. */
  day: z.string(),
  counted_at: z.string(),
  received_at: z.string(),
  grams: DbInt.nullable(),
  units: DbInt.nullable(),
  /** As it was tapped; null = in kilos or units. */
  quarters: DbInt.nullable(),
  /** Counted less recorded; null where that day's opening or sales are not known by product. Changes when sales arrive late. */
  difference: DbInt.nullable(),
  /** The most there could be then: the record plus crates without a price. */
  most: DbInt,
  /** The first count ever of this product in this shop. */
  first: z.boolean(),
  doubtful: z.boolean(),
  asked: z.boolean(),
  late: z.boolean(),
  voided_at: z.string().nullable(),
});
export type DayCount = z.infer<typeof DayCountSchema>;
export const DayCountsSchema = z.array(DayCountSchema);

/** The steps of "Cerrar tienda", in order. */
export const CLOSING_STEPS = ["waste", "counts", "scale_sales", "cash_count"] as const;
export type ClosingStepId = (typeof CLOSING_STEPS)[number];
export type StepStatus = "todo" | "partial" | "done";

/** What the shell ("Cerrar tienda") gives a step's screen. A step never writes any other way. */
export interface ClosingStepProps<Draft = unknown> {
  /** The day being closed, as last received. */
  day: ClosingDay;
  info: ClosingInfo;
  actor: "staff" | "owner";
  /** What was typed so far, kept on the tablet at every key. */
  draft: Draft | null;
  saveDraft(draft: Draft): void;
  /** Queues an entry; resolves once it is stored on the tablet, never waits for the network. */
  submit(event: Pick<TillEvent, "kind" | "payload">): Promise<void>;
  onDone(): void;
}
