import "server-only";
import { z } from "zod";
import { InvoiceExtractionSchema, InvoiceUnitExtractionSchema } from "../ai/invoice-extraction";
import { demoInvoiceExtraction, type DemoInvoiceExtraction } from "../demo/ai-fixtures";
import { attachedBytes, demoStructuredOutput, type DemoAiRequest } from "../demo/ai-responder";
import { readRows } from "../supabase/read";
import { getServiceClient } from "../supabase/server";
import { madridToday } from "../time";
import { DbNum } from "../supabase/values";
import { invoiceNumberOn, SUPPLIER_OF } from "./trade";

/**
 * The canned scan of the public demo: the local demo's invoice (../demo), but from one of the hosted
 * demo's own suppliers, with only what that supplier sells in this season and with its invented
 * costs and crates (supabase/demo/catalogue.sql).
 */

const ProductRows = z.array(z.object({ name: z.string(), category_bracket: z.string(), current_retail_price_per_kg: DbNum, default_crate_weight_grams: z.number(), iva_percent: DbNum }));
const SupplierRow = z.object({ id: z.string(), name: z.string(), tax_id: z.string() });
const NumberRows = z.array(z.object({ invoice_number: z.string() }));

/** For the one product a scan adds (not in the catalogue yet). */
const NEW_PRODUCT = { current_retail_price_per_kg: 4.15, default_crate_weight_grams: 6_000 };

/** By the size of the file. One in three brings that new product, a fruit (demoInvoiceExtraction). */
const CATEGORIES = ["Hortaliza", "Otros", "Fruta"] as const;

/** Ends in 3 cents and stays below the price. */
const costFor = (price: number) => Math.round(Math.floor(price * 6) * 10 + 3) / 100;

/** Not in alphabetical order, as no invoice is. */
const shuffled = (names: string[]) => names.map((name) => [...name].reverse().join("")).sort().map((name) => [...name].reverse().join(""));

/** As the supplier prints it, with the weight of the crate: "BERENJENA 4KG". */
function printed(line: DemoInvoiceExtraction["line_items"][number], crateGrams: number): string {
  const name = line.normalized_product_name === "Patata" ? "PATATA LAVADA" : line.raw_product_name.replace(/ [\d.]+KG$/, "");
  return `${name} ${String(crateGrams / 1000).replace(".", ",")}KG`;
}

let scans = 0;

export async function publicDemoStructuredOutput(request: DemoAiRequest): Promise<unknown> {
  // A crate photo names no supplier and no price.
  if (request.zodSchema !== InvoiceExtractionSchema && request.zodSchema !== InvoiceUnitExtractionSchema) return demoStructuredOutput(request);
  const size = attachedBytes(request.parts);
  const supplierName = SUPPLIER_OF[CATEGORIES[size % 3]];
  const today = madridToday();
  const year = today.slice(0, 4);

  const db = getServiceClient();
  const [productRows, supplierRow] = await Promise.all([
    // By weight: the canned paper has crates and kilos, and no packaged goods.
    db.from("products").select("name, category_bracket, current_retail_price_per_kg, default_crate_weight_grams, iva_percent").eq("is_active", true).eq("sold_by", "weight"),
    db.from("suppliers").select("id, name, tax_id").eq("name", supplierName).single(),
  ]);
  const products = new Map(
    readRows("products", ProductRows, productRows)
      .filter((p) => SUPPLIER_OF[p.category_bracket] === supplierName)
      .map((p) => [p.name, p]),
  );
  const supplier = readRows("suppliers", SupplierRow, supplierRow);
  const numbers = readRows("invoices", NumberRows, await db.from("invoices").select("invoice_number").eq("supplier_id", supplier.id).like("invoice_number", `${year}/%`));
  const last = Math.max(invoiceNumberOn(today), ...numbers.map((row) => Number(row.invoice_number.split("/")[1])));

  const answer = demoInvoiceExtraction(size, shuffled([...products.keys()]));
  return {
    ...answer,
    supplier_name: supplier.name,
    supplier_tax_id: supplier.tax_id,
    // The supplier's next one. The files of one scan are read at the same time: each gets another.
    invoice_number: `${year}/${last + 1 + (scans++ % 20)}`,
    line_items: answer.line_items.map((line) => {
      const product = products.get(line.normalized_product_name) ?? NEW_PRODUCT;
      const cost = costFor(product.current_retail_price_per_kg);
      const totalKg = (line.crates_bought * product.default_crate_weight_grams) / 1000;
      return {
        ...line,
        supplier_name: supplier.name,
        raw_product_name: printed(line, product.default_crate_weight_grams),
        brand_on_invoice: null,
        // The dry goods supplier prints the rate on each line; the fruit and vegetable ones print none.
        iva_percent: supplierName === SUPPLIER_OF["Frutos Secos"] && "iva_percent" in product ? product.iva_percent : null,
        total_weight_kg: totalKg,
        cost_per_kg: cost,
        line_total_eur: Math.round(totalKg * cost * 100) / 100,
      };
    }),
  };
}
