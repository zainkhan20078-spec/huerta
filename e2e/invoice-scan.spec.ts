import { ParseInvoicesResponseSchema } from "@/lib/contracts";
import { expect, test } from "./support/fixtures";
import { openUnloading } from "./support/owner";
import { nextPost } from "./support/till";

/**
 * Spec §S2-§S3 "Scan Facturas" ("Escanear facturas"): photos of the supplier's invoices become
 * draft lines to price.
 * Without GEMINI_API_KEY the demo answers any image with a canned factura from one of its two
 * suppliers (src/lib/demo/ai-responder.ts), so the pipeline runs end to end with no AI account.
 */

/** A 1x1 PNG: the canned answer does not depend on what the photo shows. */
const INVOICE_PHOTO = {
  name: "factura.png",
  mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
};

test("a scanned factura adds its lines to the price review", async ({ owner }) => {
  await openUnloading(owner);
  const cards = owner.getByRole("article");
  const cardsBefore = await cards.count();

  const picker = owner.waitForEvent("filechooser");
  await owner.getByRole("button", { name: "Escanear facturas" }).click();
  const parsed = nextPost(owner, "/api/ai/parse-invoices");
  await (await picker).setFiles(INVOICE_PHOTO);
  const response = await parsed;

  expect(response.status()).toBe(200);
  const { invoices, errors } = ParseInvoicesResponseSchema.parse(await response.json());
  expect(errors).toEqual([]);
  expect(invoices).toHaveLength(1);
  const [invoice] = invoices;
  expect(invoice.duplicate).toBe(false);
  expect(invoice.lines.length).toBeGreaterThan(0);

  await expect(owner.getByRole("heading", { name: "Facturas leídas" })).toBeVisible();
  await expect(owner.getByRole("heading", { level: 3, name: invoice.supplier_name })).toBeVisible();
  await expect(cards).toHaveCount(cardsBefore + invoice.lines.length);
});
