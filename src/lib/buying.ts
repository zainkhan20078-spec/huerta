import { z } from "zod";
import { EurSchema, IvaRateSchema, SoldBySchema, UuidSchema } from "@/lib/contracts";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";

/**
 * What the database says and stores for "Compra" and the 04:30 message (supabase/migrations/20261231100000_buying.sql).
 * null = nobody said it, or it cannot be known: never 0. The owner's only: buying_inputs() has costs.
 */

/** The order he wrote for a market day: jsonb of rpc save_purchase_order(p_market_day, p_changes), and `order` of buying_inputs(). */
export const PurchaseOrderSchema = z.object({
  market_day: z.iso.date(),
  /** null with `budget_set`: he wants none. null without it: nothing said for this day, so `last_budget` may be offered. */
  budget: DbNum.nullable(),
  budget_set: z.boolean(),
  /** What he last said for an earlier day; null = never, or none on purpose. */
  last_budget: DbNum.nullable(),
  /** The market day it was for: "El de tu último pedido, del 31". null with it. */
  last_budget_day: z.iso.date().nullable(),
  /** null = nothing written for that day yet. */
  updated_at: z.string().nullable(),
  /** Only the lines that stand: one he took out is not among them. */
  lines: z.array(z.object({ product_id: DbId, crates: DbInt, calculated: DbInt.nullable(), written_at: z.string() })),
});
export type PurchaseOrder = z.infer<typeof PurchaseOrderSchema>;

const Crates = z.number().int().min(0).max(10_000);

/** p_changes of save_purchase_order(). The times are by our clock: the device puts its own right as it writes (serverOffset(), lib/purchase/order-api.ts). */
export const PurchaseOrderChangesSchema = z.object({
  /** null = no budget, on purpose. Left out: not touched. */
  budget: EurSchema.min(0.01).nullable().optional(),
  /** When he said it; left out = now. An older one never replaces a newer one. */
  budget_at: z.iso.datetime({ offset: true }).optional(),
  lines: z
    .array(
      z.object({
        product_id: UuidSchema,
        /** null takes the line out. */
        crates: Crates.nullable(),
        /** What the app showed when he wrote it. */
        calculated: Crates.nullable().optional(),
        written_at: z.iso.datetime({ offset: true }),
      }),
    )
    .max(1000)
    .optional(),
});
export type PurchaseOrderChanges = z.infer<typeof PurchaseOrderChangesSchema>;

/** Arguments of rpc set_usual_order(). `weekday`: 0 = Sunday. null crates: back to the average of the last 4 weeks. */
export const UsualOrderInputSchema = z.object({ product_id: UuidSchema, weekday: z.number().int().min(0).max(6), crates: Crates.nullable() });

/**
 * What left the shelf of a shop between two counts: the latest one and the oldest one 7 to 28 opening days before it.
 * Grams, or units for packaged goods. `used` may be zero or less: with goods received, a delivery was written down wrong.
 */
export const CountEstimateSchema = z.object({
  shop_id: DbInt,
  product_id: DbId,
  first_count_id: DbId,
  first_at: z.string(),
  first_quantity: DbInt,
  last_count_id: DbId,
  last_at: z.string(),
  last_quantity: DbInt,
  /** Opening days between them. */
  days: DbInt,
  /** Crates left there meanwhile, published or not. */
  received: DbInt,
  transfers: DbInt,
  waste: DbInt,
  used: DbInt,
});

/** jsonb of rpc buying_inputs(p_day). Every window of days counts from p_day, so it says the same the evening before, at 04:30 and at the market. */
export const BuyingInputsSchema = z.object({
  day: z.iso.date(),
  order: PurchaseOrderSchema,
  /** Shop id -> it opens that day. */
  opens: z.record(z.string(), z.boolean()),
  /**
   * Days on which every sale of the shop has its product, from 15 days before p_day; not one the till was off for part of,
   * and none before the shop's last restart. Today is among them while the shop still sells: `stillSelling()` knows.
   */
  detail_days: z.array(z.object({ shop_id: DbInt, day: z.iso.date() })),
  /**
   * Packaged goods sold on a day of `detail_days`, at the till and on the scale, by when they were sold. No row: none sold that day,
   * so an average divides by the shop's detail days and not by these rows. Of any other day nothing is known. Kilos: stock_history.
   */
  units_days: z.array(z.object({ shop_id: DbInt, product_id: DbId, day: z.iso.date(), units: DbInt })),
  counts: z.array(CountEstimateSchema),
  shops: z.array(
    z.object({
      shop_id: DbInt,
      product_id: DbId,
      basis: z.enum(["current", "count", "none"]),
      /** What the ledger says now; the stock only where basis is "current". */
      quantity: DbInt,
      /** The last count of a day before p_day that an order may rest on; null = none. */
      counted_at: z.string().nullable(),
      counted: DbInt.nullable(),
      counted_quarters: DbInt.nullable(),
      /** The evening it was made for; null with a count: at another time of day. */
      closing_day: z.iso.date().nullable(),
      /** The day it belongs to. */
      counted_day: z.iso.date().nullable(),
      /** Opening days after that day and before p_day. */
      counted_days_ago: DbInt.nullable(),
      arrived_since: z.boolean(),
      /** In the 28 days before p_day. */
      received_lately: z.boolean(),
    }),
  ),
  /**
   * Crates left in a shop whose price is not published yet: on the shelf, in no `quantity`, and there even if `shops` has no
   * row of the product. Not those a later count already holds. With one of these a product is never sold out.
   */
  waiting: z.array(z.object({ shop_id: DbInt, product_id: DbId, crates: DbInt, quantity: DbInt, last_left_at: z.string() })),
  /** What was bought on p_day's weekday in the last 4 weeks; no row = nothing that day. */
  usual: z.array(z.object({ product_id: DbId, day: z.iso.date(), crates: DbInt })),
  /** Product id -> his usual order of that weekday. */
  set_by_hand: z.record(z.string(), DbInt),
  /** The last published purchase; no row = never bought. */
  costs: z.array(
    z.object({
      product_id: DbId,
      cost_per_kg: DbNum.nullable(),
      cost_per_unit: DbNum.nullable(),
      iva_percent: DbInt.pipe(IvaRateSchema),
      units_per_case: DbInt.nullable(),
      /** With its own tax, per kilo or per unit. */
      true_cost: DbNum,
      crates: DbInt,
      day: z.iso.date().nullable(),
    }),
  ),
  /** Every product, also those off sale. */
  products: z.array(
    z.object({
      id: DbId,
      name: z.string(),
      category_bracket: z.string(),
      sold_by: SoldBySchema,
      is_active: z.boolean(),
      default_crate_weight_grams: DbInt.nullable(),
      units_per_case: DbInt.nullable(),
      /** null = nobody has set one: nothing is said of it. */
      min_units: DbInt.nullable(),
    }),
  ),
});
export type BuyingInputs = z.infer<typeof BuyingInputsSchema>;
