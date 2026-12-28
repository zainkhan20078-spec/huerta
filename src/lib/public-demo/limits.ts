import "server-only";
import { z } from "zod";
import { clientKey } from "../auth/pin-limiter";
import type { ConfirmUnloadingInput, ManualItemInput, PublishDraftsInput, SaleItemInput, ShopId } from "../contracts";
import { getAuthSecret } from "../env";
import { AppError } from "../errors";
import { readRows } from "../supabase/read";
import { getServiceClient } from "../supabase/server";
import { DEMO_LIMITS, DEMO_SUPPLIER_NAME, visitorNetwork } from "./config";
import { demoDb, isPublicDemo } from "./state";

/**
 * Everything an anonymous visitor of the public demo may not do. Each rule returns its input
 * untouched for a real shop (flag off: no database call). In the demo each also spends one
 * write of the visitor's hourly budget.
 */

export const DEMO_MESSAGES = {
  tooMany: "Demo pública: demasiados cambios seguidos. Inténtalo dentro de un rato.",
  full: "Demo pública: la demo está llena por hoy. Se vacía sola cada noche.",
  tooManyPending: "Demo pública: esta tienda ya tiene 5 solicitudes pendientes. Apruébalas o recházalas como encargado.",
  starting: "Demo pública: los datos se están cargando. Recarga la página en unos segundos.",
  cost: "Demo pública: el coste no puede ser mayor que el precio de venta.",
  catalogueOnly: "Demo pública: elige un producto que ya esté en el catálogo.",
  price: "Demo pública: usa un precio entre 0,10 y 60 €/kg.",
  saleTooBig: "Demo pública: el ticket es demasiado grande (máximo 15 líneas, 15 kg por línea y 40 kg en total).",
  tooManyDrafts: "Demo pública: ya hay muchas líneas sin publicar. Publícalas antes de añadir más.",
  saleTooOld: "Demo pública: no se admiten ventas de hace más de 24 horas.",
  spoilageTooBig: "Demo pública: máximo 15 kg por merma.",
  tooManyCrates: "Demo pública: máximo 20 cajas por solicitud.",
  sharedSetting: "Demo pública: los días de cierre no se pueden cambiar, porque los comparten todos los visitantes.",
  deliverySize: "Demo pública: máximo 100 cajas y 2.000 kg por producto, y al menos 0,1 kg por caja.",
} as const;

function demoRefusal(message: string, status: 422 | 429 = 422): AppError {
  return new AppError(status, status === 429 ? "DEMO_RATE_LIMITED" : "DEMO_LIMIT", message);
}

const AllowWriteSchema = z.enum(["ok", "rate", "full", "transfers", "starting", "drafts"]);

export interface DemoWrite {
  /** The shop asking for crates. */
  transferTo?: ShopId;
  /** The write adds invoice lines waiting to be published. */
  addsDrafts?: boolean;
}

/** Call before every visitor write, after authorization. */
export async function limitDemoWrite({ transferTo, addsDrafts }: DemoWrite = {}): Promise<void> {
  if (!(await isPublicDemo())) return;
  // Keyed by network as the PIN limiter derives it (not by a droppable cookie), hashed with AUTH_SECRET.
  const key = await clientKey(getAuthSecret(), null, visitorNetwork);
  const args = { p_client_key: key, ...(transferTo === undefined ? {} : { p_transfer_to: transferTo }), ...(addsDrafts ? { p_drafts: true } : {}) };
  const verdict = readRows("rpc:public_demo_allow_write", AllowWriteSchema, await demoDb().rpc("public_demo_allow_write", args));
  if (verdict === "rate") throw demoRefusal(DEMO_MESSAGES.tooMany, 429);
  if (verdict === "full") throw demoRefusal(DEMO_MESSAGES.full, 429);
  if (verdict === "transfers") throw demoRefusal(DEMO_MESSAGES.tooManyPending);
  if (verdict === "starting") throw demoRefusal(DEMO_MESSAGES.starting);
  if (verdict === "drafts") throw demoRefusal(DEMO_MESSAGES.tooManyDrafts);
}

/** The weekly closing days change the advice of every visitor, so in the demo they stay as they are. */
export async function refuseDemoClosingDays(): Promise<void> {
  if (await isPublicDemo()) throw demoRefusal(DEMO_MESSAGES.sharedSetting);
}

function assertDemoPrice(price: number): void {
  if (price < DEMO_LIMITS.minPricePerKg || price > DEMO_LIMITS.maxPricePerKg) throw demoRefusal(DEMO_MESSAGES.price);
}

/** true = the public demo (the caller then drops the client's free text). */
export async function assertDemoSale(items: readonly SaleItemInput[], soldAt: string): Promise<boolean> {
  if (!(await isPublicDemo())) return false;
  const tooBig =
    items.length > DEMO_LIMITS.maxSaleLines ||
    items.some((i) => i.grams_sold > DEMO_LIMITS.maxGramsPerLine) ||
    items.reduce((sum, i) => sum + i.grams_sold, 0) > DEMO_LIMITS.maxGramsPerSale;
  if (tooBig) throw demoRefusal(DEMO_MESSAGES.saleTooBig);
  if (Date.now() - Date.parse(soldAt) > DEMO_LIMITS.maxSaleAgeHours * 3_600_000) throw demoRefusal(DEMO_MESSAGES.saleTooOld);
  for (const item of items) assertDemoPrice(item.price_per_kg);
  await limitDemoWrite();
  return true;
}

export async function assertDemoSpoilage(grams: number): Promise<boolean> {
  if (!(await isPublicDemo())) return false;
  if (grams > DEMO_LIMITS.maxGramsPerLine) throw demoRefusal(DEMO_MESSAGES.spoilageTooBig);
  await limitDemoWrite();
  return true;
}

/** true = the public demo (the caller then sends no alert). */
export async function assertDemoTransfer(crates: number, toShop: ShopId): Promise<boolean> {
  if (!(await isPublicDemo())) return false;
  if (crates > DEMO_LIMITS.maxCratesPerRequest) throw demoRefusal(DEMO_MESSAGES.tooManyCrates);
  await limitDemoWrite({ transferTo: toShop });
  return true;
}

/** No visitor photo or image URL is attached to anything. */
export async function demoConfirmUnloading(input: ConfirmUnloadingInput): Promise<ConfirmUnloadingInput> {
  if (!(await isPublicDemo())) return input;
  await limitDemoWrite();
  return { ...input, photo_url: null, product_image_url: null };
}

export async function demoPublish(items: PublishDraftsInput["items"]): Promise<void> {
  if (!(await isPublicDemo())) return;
  for (const item of items) assertDemoPrice(item.final_retail_price_per_kg);
  await limitDemoWrite();
}

const CatalogueSchema = z.array(z.object({ name: z.string(), category_bracket: z.string(), default_crate_weight_grams: z.number() }));
const SupplierSchema = z.array(z.object({ name: z.string() }));

const fold = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase("es");

/**
 * "+ Add Manual Item" is the one place a visitor could publish a name to everybody: in the
 * demo it only takes products and suppliers that already exist, with their own spelling,
 * category and crate weight.
 */
export async function demoManualItem(input: ManualItemInput): Promise<ManualItemInput> {
  if (!(await isPublicDemo())) return input;
  assertDemoPrice(input.final_retail_price_per_kg);
  if (input.cost_per_kg > input.final_retail_price_per_kg) throw demoRefusal(DEMO_MESSAGES.cost);
  const crates = input.crates_by_shop["1"] + input.crates_by_shop["2"] + input.crates_by_shop["3"];
  const sizeOk =
    crates <= DEMO_LIMITS.maxDeliveryCrates &&
    input.total_weight_kg <= DEMO_LIMITS.maxDeliveryKg &&
    input.total_weight_kg >= crates * DEMO_LIMITS.minKgPerCrate;
  if (!sizeOk) throw demoRefusal(DEMO_MESSAGES.deliverySize);
  const db = getServiceClient();
  const [products, suppliers] = await Promise.all([
    db.from("products").select("name, category_bracket, default_crate_weight_grams"),
    db.from("suppliers").select("name"),
  ]);
  const wanted = fold(input.product_name);
  const product = readRows("products", CatalogueSchema, products).find((p) => fold(p.name) === wanted);
  if (!product) throw demoRefusal(DEMO_MESSAGES.catalogueOnly);
  const supplier =
    input.supplier_name === null ? undefined : readRows("suppliers", SupplierSchema, suppliers).find((s) => fold(s.name) === fold(input.supplier_name ?? ""));
  await limitDemoWrite({ addsDrafts: true });
  return {
    ...input,
    product_name: product.name,
    category_bracket: product.category_bracket as ManualItemInput["category_bracket"],
    crate_weight_kg: product.default_crate_weight_grams / 1000,
    // Never without a supplier: an unsigned invoice counts as real data (setup.sql).
    supplier_name: supplier?.name ?? DEMO_SUPPLIER_NAME,
  };
}
