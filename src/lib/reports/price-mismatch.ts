import { z } from "zod";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";

/** Rows of daily_price_mismatches(day): lines charged at another price than the list price, per shop × product × prices. */
export const PriceMismatchRowsSchema = z.array(
  z.object({
    shop_id: DbInt,
    product_id: DbId,
    product_name: z.string(),
    sold_price_per_kg: DbNum,
    list_price_per_kg: DbNum,
    lines: DbInt,
  }),
);

export type PriceMismatchRow = z.output<typeof PriceMismatchRowsSchema>[number];
