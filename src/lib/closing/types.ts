import { z } from "zod";
import { ShopDaySchema } from "@/lib/shop-day";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";
import type { TypedCount } from "./typed-figures";

/**
 * What the closing screens show: a shop's evening as the database has it. The tablet receives
 * ClosingInfo with its normal stock poll, so the screens open without a network; the owner
 * reads every shop at once (rpc closing_overview). Client-safe.
 *
 * null always means "nobody said" or "not known". No field here is 0 for a missing figure.
 */

/** Why the drawer has no verdict. The last one only a tablet says: private.cash_result() knows no other. */
export const CASH_MISSING = [
  "opening_float",
  "card",
  "bizum",
  "takings",
  "takings_of_one_day",
  "unsent_sales",
  /** A tablet still has a sale, a payment, a total or a count of that day. */
  "unsent_entries",
  /** Another tablet that worked there in the last seven days has said nothing since the money was counted: see `silent`. */
  "silent_tablet",
  /** Somebody paid between two figures of the same count. */
  "sold_meanwhile",
  /** Counted the next day, with that day's money already in it, or where nobody can tell: a shop on its scale. */
  "counted_late",
  "previous_count",
  "no_connection",
] as const;
export type CashMissing = (typeof CASH_MISSING)[number];

/** What a count carries of the result as it stood on the screen (payload.shown): these figures and nothing else. */
export const ShownSchema = z.object({
  status: z.enum(["unknown", "ok", "short", "over"]),
  missing: z.array(z.enum(CASH_MISSING)).max(CASH_MISSING.length),
  takings: z.number().nullable(),
  cash_in: z.number(),
  cash_out: z.number(),
  expected: z.number().nullable(),
  difference: z.number().nullable(),
  without_bizum: z.number().nullable(),
});
export type Shown = z.infer<typeof ShownSchema>;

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
    /** Charged that day after the money was counted, so not in the sum; null = nothing. */
    after_count: z.object({ count: DbInt, total: DbNum, cash: DbNum }).nullable(),
    /** The sum as far as it goes, where only the Bizum is missing: there is no verdict yet. */
    without_bizum: DbNum.nullable(),
    /** Of the sales the tablet still had to send then, those that have not arrived yet. */
    unsent_sales: DbInt,
    counted_at: z.string(),
    /** When this version was made. The money counted last stands, and of it the last version. The server always sends it and the five below. */
    made_at: z.string().optional(),
    /** Nobody typed the opening money: it is what the evening before left, also when that is put right later. */
    opening_filled: z.boolean().optional(),
    /** "Según los tickets": bizum_total is what they say now. */
    bizum_by_tickets: z.boolean().optional(),
    /** The tablets that do not answer: since when at least one of them, and how many. Somebody has to say whether they were used after that. */
    silent: z.object({ since: z.string(), count: DbInt }).nullable().optional(),
    /**
     * Those of them the shop may be asked about. null: the owner has said that they were used, and only he changes that, or the tablet
     * itself by sending something (decision 93).
     */
    asked: z.object({ since: z.string(), count: DbInt }).nullable().optional(),
    /** The answer that counts, and when it was given: the owner's where there is one. null = nobody was asked. */
    others_used: z.boolean().nullable().optional(),
    others_at: z.string().nullable().optional(),
    /**
     * The tablets of which somebody said that they had not been used after their last word, here or at another count. The
     * owner can put a wrong "No" right: rpc answer_silent_tablet(count_id, 'used') asks about them again. null = none.
     */
    answered: z.object({ since: z.string(), count: DbInt }).nullable().optional(),
    /** The owner's word about these tablets, where it holds, and what the shop said after it, which moves nothing. */
    owner_said: z.object({ used: z.boolean(), at: z.string() }).nullable().optional(),
    shop_said: z.object({ used: z.boolean(), at: z.string() }).nullable().optional(),
    /** When those figures were typed, and the first pile was counted; null = not said. */
    card_at: z.string().nullable().optional(),
    bizum_at: z.string().nullable().optional(),
    counting_from: z.string().nullable().optional(),
    count_id: DbId,
    /** How often the drawer was counted that day: the last count stands. */
    versions: DbInt,
  }),
]);
export type CashResult = z.infer<typeof CashResultSchema>;

export const CashMovementSchema = z.object({
  id: DbId,
  direction: z.enum(["in", "out"]),
  reason: z.string(),
  amount: DbNum,
  occurred_at: z.string(),
  /** The movement this one takes back. */
  cancels: DbId.nullable(),
});
export type CashMovement = z.infer<typeof CashMovementSchema>;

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
      /** Every count and version, oldest first; the last one not taken back is the result above. */
      counts: z.array(
        z.object({
          count_id: DbId,
          counted_at: z.string(),
          made_at: z.string(),
          opening_float: DbNum.nullable(),
          card_total: DbNum.nullable(),
          bizum_total: DbNum.nullable(),
          opening_filled: z.boolean(),
          bizum_by_tickets: z.boolean(),
          typed_takings: DbNum.nullable(),
          counted: DbNum,
          float_left: DbNum.nullable(),
          /** The sum as the person saw it. */
          shown: z.record(z.string(), z.unknown()).nullable(),
          /** The owner took it back: it is in no sum. */
          voided_at: z.string().nullable(),
        }),
      ),
      /**
       * What the drawer came to from its first "Faltan" or "Sobran" on, and what changed it (decision 98). For the owner alone: no
       * answer to a shop has it. preview: seen by the shop before it saved.
       */
      history: z
        .array(
          z.object({
            at: z.string(),
            status: z.enum(["none", "unknown", "ok", "short", "over"]),
            difference: DbNum.nullable(),
            missing: z.array(z.enum(CASH_MISSING)),
            previous_day: z.string().nullable(),
            preview: z.boolean(),
            cause: z.string(),
            detail: z.object({
              of_day: z.string().optional(), amount: DbNum.optional(), used: z.boolean().optional(), changed: z.array(z.string()).optional(), waiting: z.boolean().optional(), direction: z.enum(["in", "out"]).optional(),
            }),
            by_owner: z.boolean(),
            /** What it was worked out from; what nobody knew is not in it. */
            figures: z
              .object({ opening_float: DbNum, takings: DbNum, card_total: DbNum, bizum_total: DbNum, cash_in: DbNum, cash_out: DbNum, counted: DbNum })
              .partial()
              .optional(),
          }),
        )
        .default([]),
      /** Entries taken back stay, with the one that takes them back. */
      movements: z.array(CashMovementSchema),
    }),
  ),
);
/** `typed`: each version's card and Bizum totals beside the tickets, and its opening money beside the evening before (rpc typed_against_tickets), added by whoever loads it for the owner. */
export type CashDay = z.infer<typeof CashDaysSchema>[number] & { typed?: TypedCount[] };

export const TypedCountsSchema: z.ZodType<TypedCount[]> = z.array(
  z.object({
    count_id: DbId, day: z.string(), made_at: z.string(), voided: z.boolean(), by_owner: z.boolean(),
    card: DbNum.nullable(), card_tickets: DbNum, bizum: DbNum.nullable(), bizum_tickets: DbNum,
    scale: DbNum.nullable(), opening: DbNum.nullable(), opening_left: DbNum.nullable(), opening_day: z.string().nullable(),
  }),
);

export const ClosingDaySchema = z.object({
  day: z.string(),
  state: ShopDaySchema.shape.state,
  /** The till was off for hours of the day. The server always says it; optional for a day the tablet builds itself. */
  part_day: z.boolean().optional(),
  /** null = not closed. */
  finished_at: z.string().nullable(),
  /** The products of "Qué queda", fixed by the first count of that closing; null before it. */
  count_list: z.array(DbId).nullable(),
  /** How many it asks for, fixed or not; 0 = nothing to count, null = a past day that never began it. */
  to_count: DbInt.nullable(),
  /** The last answer for each product. */
  counted: z.array(z.object({ product_id: DbId, grams: DbInt.nullable(), units: DbInt.nullable(), quarters: DbInt.nullable(), counted_at: z.string() })),
  /** Entries taken back stay (voided_at), out of every sum. */
  waste: z.array(
    z.object({
      event_id: DbId,
      product_id: DbId,
      grams: DbInt.nullable(),
      units: DbInt.nullable(),
      at: z.string(),
      /** How it was entered; null on rows from before the queue. */
      entry: z.enum(["scale", "typed", "crates", "units"]).nullable(),
      voided_at: z.string().nullable(),
      /** Only for the owner: it looked odd, somebody confirmed it, it was more than a week on its way. */
      doubtful: z.boolean().optional(),
      asked: z.boolean().optional(),
      late: z.boolean().optional(),
    }),
  ),
  booking: z
    .object({
      id: DbId,
      day_from: z.string(),
      day_to: z.string(),
      has_products: z.boolean(),
      made_at: z.string(),
      /** null = cannot be worked out: an earlier total it takes off is gone. */
      takings: DbNum.nullable(),
      /** What stood here before it was put right, oldest first. */
      earlier: z.array(z.object({ takings: DbNum.nullable(), made_at: z.string() })),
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
  /**
   * The change that should be in the drawer when the day begins: what the last count of the day before left. All
   * null before the first count ever; `amount` null and `day` set: that day was not counted.
   */
  float: z.object({
    amount: DbNum.nullable(),
    day: z.string().nullable(),
    after_cash: DbNum.nullable(),
    /**
     * Put in, or below zero taken out, on the days off since `day`. `amount` has it already; this is to say why. The server
     * always sends it; optional for a screen that builds the next day itself.
     */
    moved: DbNum.nullable().optional(),
    counted_before: z.boolean(),
  }),
  movements: z.array(CashMovementSchema),
  tickets: z.object({ count: DbInt, total: DbNum, bizum: DbNum }),
});
export type ClosingDay = z.infer<typeof ClosingDaySchema>;

/** rpc void_scale_booking(p_booking_id) and void_cash_count(p_count_id): the owner's. Nothing is deleted. */
export const VoidedBookingSchema = z.object({ booking_id: DbId, already_voided: z.boolean() });
export const VoidedCashCountSchema = z.object({ count_id: DbId, already_voided: z.boolean() });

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
  /** When the price of now was published. */
  changed_at: z.string().nullable(),
  /** Since when the scale may be wrong: the first price that was not the confirmed one, also if it has come back since. */
  since: z.string(),
});
export type ChangedPrice = z.infer<typeof ChangedPriceSchema>;

/** `closing` of rpc till_snapshot(p_shop_id), and rpc closing_info(p_shop_id, p_day): one shop, no costs, no margins. */
export const ClosingInfoSchema = z.object({
  /** The day it was asked for. */
  today: z.string(),
  /** The shop's opening day before today: the other day staff may still finish. */
  previous_day: z.string(),
  opening_days_set: z.boolean(),
  /** previous_day, then today. */
  days: z.tuple([ClosingDaySchema, ClosingDaySchema]),
  /** At most 8. Used until count_list is fixed. */
  count_candidates: z.array(DbId),
  /** Products counted here at least once: a first count is an opening balance (countQuestion). */
  counted_before: z.array(DbId),
  /** Crates left in the shop whose price is not published yet: on the shelf, not in the stock. */
  waiting: z.array(z.object({ product_id: DbId, quantity: DbInt })),
  /** What a crate of the last delivery here weighs, only where the product's crates usually weigh something else. */
  crate_grams: z.array(z.object({ product_id: DbId, grams: DbInt })),
  /** Opening days since the last total with neither total nor ticket, oldest first, at most 6; null = opening days not set. */
  days_without_total: z.array(z.string()).nullable(),
  /** The last 30 days, newest first. */
  scale_totals: z.array(ScaleTotalSchema),
  /**
   * What this shop's scale may not have yet, as one looks for it there: by code, those without one last. Never null; absent
   * only if it could not be read, and then the tablet keeps the last list it had. Of a price never confirmed there: what was
   * published since a fixed day (DECISIONS 90), not a moving one.
   */
  prices: z.array(ChangedPriceSchema).nullable().optional(),
  /** The last time somebody said here that prices were in the scale; null = never. */
  prices_confirmed_at: z.string().nullable().optional(),
});
export type ClosingInfo = z.infer<typeof ClosingInfoSchema>;

/** jsonb of rpc scale_price_status(), for the owner: each shop whose till is off. */
export const ScalePriceStatusSchema = z.array(
  z.object({
    shop_id: DbInt,
    /** null = never. */
    confirmed_at: z.string().nullable(),
    prices: z.array(ChangedPriceSchema),
    /** Older prices that nobody ever compared with those scales. */
    unchecked: DbInt,
    /** A price has been waiting since before today, and the shop has opened since. */
    overdue: z.boolean(),
  }),
);
export type ScalePriceStatus = z.infer<typeof ScalePriceStatusSchema>;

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

/** Rows of public.scale_codes of one shop, for "Añadir productos": what each code of its scales is. A code nobody has linked has none. */
export const ScaleCodesSchema = z.array(z.object({ code: z.string(), product_id: DbId }));

/**
 * `other_price_differences` of rpc day_close(): goods by unit at the till, and rows of a scale, charged away from the published
 * price. Weighed goods at the till are in `price_differences`.
 */
export const OtherPriceDifferenceSchema = z.object({
  source: z.enum(["till", "scale"]),
  shop_id: DbInt,
  product_id: DbId,
  /** One of the two. */
  grams: DbInt.nullable(),
  units: DbInt.nullable(),
  amount: DbNum,
  /** At the published price. Units on a scale: the right amount nearest to the one charged (scaleAmountRange()). */
  list_amount: DbNum,
  /** amount − list_amount. */
  difference: DbNum,
  /**
   * What the same goods come to at each price of the 14 days before, the last to go first: is one of them the amount, the scale
   * still had the old price. The offer of goods by unit belongs to the price. [] = there was no other; null = the till.
   */
  old_prices: z.array(z.object({ price: DbNum, offer_units: DbInt.nullable(), offer_price: DbNum.nullable(), amount: DbNum })).nullable(),
});
export type OtherPriceDifference = z.infer<typeof OtherPriceDifferenceSchema>;
export const OtherPriceDifferencesSchema = z.array(OtherPriceDifferenceSchema);

/** The steps of "Cerrar tienda", in order. Waste is noted all day and is none. */
export const CLOSING_STEPS = ["counts", "scale_sales", "cash_count"] as const;
export type ClosingStepId = (typeof CLOSING_STEPS)[number];
export type StepStatus = "todo" | "partial" | "done";
