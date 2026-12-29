import { z } from "zod";
import { CategoryBracketSchema, IvaRateSchema, SoldBySchema } from "@/lib/contracts";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";

/**
 * rpc price_book(): every product with its price, since when, the price before it, its rate and its
 * last published purchase. For the owner's screens only: it holds costs. Client-safe.
 *
 * null always means "none" or "nobody has said", never 0.
 */

const PriceSchema = {
  /** One of the two, by how the product is sold; both null for a product without a price. */
  price_per_kg: DbNum.nullable(),
  unit_price: DbNum.nullable(),
};

export const PriceBookRowSchema = z.object({
  product_id: DbId,
  name: z.string(),
  category_bracket: CategoryBracketSchema,
  sold_by: SoldBySchema,
  /** Published at least once, and on sale. */
  is_active: z.boolean(),
  is_promo: z.boolean(),
  /** null = a product never published whose rate the owner has still to say. */
  iva_percent: DbInt.pipe(IvaRateSchema).nullable(),
  units_per_case: DbInt.nullable(),
  min_units: DbInt.nullable(),
  ...PriceSchema,
  offer_units: DbInt.nullable(),
  offer_price: DbNum.nullable(),
  /** ISO time from which this price is in force. */
  price_since: z.string().nullable(),
  /** The last price that was another one. */
  before: z.object(PriceSchema).nullable(),
  /** The purchase a sale takes its cost from: the newest published line, whoever sold it. Costs as printed, without tax. */
  last_purchase: z
    .object({
      invoice_line_id: DbId,
      cost_per_kg: DbNum.nullable(),
      cost_per_unit: DbNum.nullable(),
      iva_percent: DbInt.pipe(IvaRateSchema),
      supplier_name: z.string().nullable(),
      invoice_date: z.string(),
      published_at: z.string(),
    })
    .nullable(),
});
export type PriceBookRow = z.infer<typeof PriceBookRowSchema>;
export const PriceBookSchema = z.array(PriceBookRowSchema);
