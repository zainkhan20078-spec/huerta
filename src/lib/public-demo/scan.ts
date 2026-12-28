import "server-only";
import { z } from "zod";
import type { DemoInvoiceExtraction } from "../demo/ai-fixtures";
import { demoStructuredOutput, type DemoAiRequest } from "../demo/ai-responder";
import { readRows } from "../supabase/read";
import { getServiceClient } from "../supabase/server";
import { DbNum } from "../supabase/values";

/**
 * The canned scan of the public demo. The local demo's answer (../demo) with every supplier,
 * cost and weight replaced by the hosted demo's own invented ones (supabase/demo/catalogue.sql).
 */

const ProductRows = z.array(z.object({ name: z.string(), current_retail_price_per_kg: DbNum, default_crate_weight_grams: z.number() }));
const SupplierRows = z.array(z.object({ name: z.string(), tax_id: z.string() }));

/** For the one product a scan adds (not in the catalogue yet). */
const NEW_PRODUCT = { price: 4.15, crateGrams: 6_000 };

/** Ends in 3 cents and stays below the price. */
const costFor = (price: number) => Math.round(Math.floor(price * 6) * 10 + 3) / 100;

function isInvoice(answer: unknown): answer is DemoInvoiceExtraction {
  return typeof answer === "object" && answer !== null && "line_items" in answer;
}

export async function publicDemoStructuredOutput(request: DemoAiRequest): Promise<unknown> {
  const answer = demoStructuredOutput(request);
  // A crate photo names no supplier and no price.
  if (!isInvoice(answer)) return answer;
  const db = getServiceClient();
  const [productRows, supplierRows] = await Promise.all([
    db.from("products").select("name, current_retail_price_per_kg, default_crate_weight_grams"),
    db.from("suppliers").select("name, tax_id").order("name"),
  ]);
  const products = new Map(readRows("products", ProductRows, productRows).map((p) => [p.name.toLowerCase(), p]));
  const suppliers = readRows("suppliers", SupplierRows, supplierRows);
  const supplier = suppliers[answer.line_items.length % suppliers.length];
  return {
    ...answer,
    supplier_name: supplier.name,
    supplier_tax_id: supplier.tax_id,
    line_items: answer.line_items.map((line) => {
      const known = products.get(line.normalized_product_name.toLowerCase());
      const cost = costFor(known?.current_retail_price_per_kg ?? NEW_PRODUCT.price);
      const totalKg = (line.crates_bought * (known?.default_crate_weight_grams ?? NEW_PRODUCT.crateGrams)) / 1000;
      return {
        ...line,
        supplier_name: supplier.name,
        brand_on_invoice: null,
        total_weight_kg: totalKg,
        cost_per_kg: cost,
        line_total_eur: Math.round(totalKg * cost * 100) / 100,
      };
    }),
  };
}
