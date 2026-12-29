"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action } from "@/lib/actions";
import { ManualItemFormSchema, toCreateManualItemPayload } from "@/lib/admin/manual-item";
import { toCreateManualUnitPayload } from "@/lib/admin/manual-unit-item";
import { resolveProductImageUrl } from "@/lib/admin/product-image";
import {
  DeleteUnloadingResultSchema,
  ManualItemResultSchema,
  PUBLISH_SKIP_MESSAGES,
  PublishResultSchema,
  RecordUnloadingResultSchema,
  type PublishSkipReason,
} from "@/lib/admin/rpc-results";
import { PublishDraftsActionSchema, UndoUnloadingInputSchema, type UndoUnloadingInput } from "@/lib/admin/schemas";
import {
  ConfirmUnloadingInputSchema,
  DraftSoldByInputSchema,
  DraftSoldByResultSchema,
  ManualUnitItemInputSchema,
  MinUnitsInputSchema,
  PricePerKgSchema,
  UnitPriceSchema,
  UuidSchema,
  type ActionResult,
  type ConfirmUnloadingInput,
  type DraftSoldByInput,
  type ManualItemInput,
  type ManualUnitItemInput,
  type PublishDraftsInput,
  type ShopId,
} from "@/lib/contracts";
import { AppError, parseInput } from "@/lib/errors";
import { featureOn, requireFeature } from "@/lib/features/server";
import { log } from "@/lib/log";
import { formatPriceNumber } from "@/lib/money";
import { readRows } from "@/lib/supabase/read";
import { callRpc, rpcAppError } from "@/lib/supabase/rpc-errors";
import { getServiceClient, STORAGE_BUCKETS, type ServiceClient } from "@/lib/supabase/server";
import { DbId, DbInt, DbNum } from "@/lib/supabase/values";

/**
 * Owner-only mutations of /admin/unloading (ARCHITECTURE.md §4 "Admin server actions").
 * Each one: action("owner") -> parseInput -> callRpc (Zod-parsed jsonb result)
 * -> revalidatePath (the re-rendered page ships in the same response).
 */

function revalidateAdmin(): void {
  revalidatePath("/admin/unloading");
  revalidatePath("/admin");
}

export interface ConfirmUnloadingResult {
  unloading_event_id: string;
  invoice_line_id: string;
  shop_id: ShopId;
  confirmed_crates: number;
  crates_unloaded: number;
  remaining_unallocated_crates: number;
  posted_to_ledger: boolean;
  /** The cropped crate photo was attached to the (draft) line as its proposed POS image. */
  image_attached: boolean;
}

const UpdatedIdsSchema = z.array(z.object({ id: DbId }));

/**
 * The crop is persisted only here, on the line the owner confirmed (analyze-crate-photo
 * never writes it). Best effort: the unloading is already recorded, so a rejected or
 * failed image is logged and reported as image_attached:false, never as a failure.
 * Published lines are left alone (status = 'draft' matches no row): their product image
 * was set when they were published.
 */
async function attachProposedImage(db: ServiceClient, invoiceLineId: string, rawUrl: string): Promise<boolean> {
  const bucket = db.storage.from(STORAGE_BUCKETS.productImages);
  const imageUrl = resolveProductImageUrl(rawUrl, (path) => bucket.getPublicUrl(path).data.publicUrl);
  if (imageUrl === null) {
    log.warn("admin.unloading.image_rejected", { invoice_line_id: invoiceLineId });
    return false;
  }
  try {
    const query = db.from("invoice_lines").update({ proposed_image_url: imageUrl }).eq("id", invoiceLineId).eq("status", "draft").select("id");
    return readRows("invoice_lines.proposed_image_url", UpdatedIdsSchema, await query).length > 0;
  } catch (err) {
    log.warn("admin.unloading.image_not_attached", { invoice_line_id: invoiceLineId }, err);
    return false;
  }
}

/**
 * "[ Shop n ]" tapped in the AssignShopModal -> record_unloading_event (draft lines, or
 * published lines with crates left: those post to the ledger at once), then the crop.
 */
export async function confirmUnloading(input: ConfirmUnloadingInput): Promise<ActionResult<ConfirmUnloadingResult>> {
  return action("admin/confirmUnloading", "owner", async () => {
    // The write half of the crate scan ("Escanear cajas").
    await requireFeature("crate_scan");
    const v = parseInput(ConfirmUnloadingInputSchema, input);
    const db = getServiceClient();
    const r = await callRpc(
      db,
      "record_unloading_event",
      {
        p_invoice_line_id: v.invoice_line_id,
        p_shop_id: v.shop_id,
        p_confirmed_crates: v.confirmed_crates,
        ...(v.ai_detected_crates !== null ? { p_ai_detected_crates: v.ai_detected_crates } : {}),
        ...(v.photo_url !== null ? { p_photo_url: v.photo_url } : {}),
      },
      RecordUnloadingResultSchema,
    );
    const imageAttached = v.product_image_url === null ? false : await attachProposedImage(db, v.invoice_line_id, v.product_image_url);

    revalidateAdmin();
    return {
      unloading_event_id: r.unloading_event_id,
      invoice_line_id: r.invoice_line_id,
      shop_id: r.shop_id,
      confirmed_crates: v.confirmed_crates,
      crates_unloaded: r.crates_unloaded,
      remaining_unallocated_crates: r.remaining_unallocated_crates,
      posted_to_ledger: r.posted_to_ledger,
      image_attached: imageAttached,
    };
  });
}

const LineOfferRowsSchema = z.array(z.object({ id: DbId, products: z.object({ is_promo: z.boolean() }).nullable() }));

/** "Ofertas" off: each product keeps the flag it has stored, so switching back on brings the offers back. */
async function keepOfferFlags(db: ServiceClient, items: PublishDraftsInput["items"]): Promise<PublishDraftsInput["items"]> {
  const query = db
    .from("invoice_lines")
    .select("id, products(is_promo)")
    .in("id", items.map((item) => item.invoice_line_id));
  const lines = readRows("invoice_lines.offer_flags", LineOfferRowsSchema, await query);
  const flags = new Map(lines.map((line) => [line.id.toLowerCase(), line.products?.is_promo ?? false]));
  return items.map((item) => ({ ...item, is_promo: flags.get(item.invoice_line_id.toLowerCase()) ?? false }));
}

const ChangePriceSchema = z.object({ product_id: UuidSchema, price_per_kg: PricePerKgSchema, is_promo: z.boolean().optional() });

/** "Cambiar un precio" -> set_product_price: the price and nothing else, no invoice, cost or stock. */
export async function changePrice(input: z.input<typeof ChangePriceSchema>): Promise<ActionResult<{ product_id: string }>> {
  return action("admin/changePrice", "owner", async () => {
    await requireFeature("direct_price");
    const { product_id, price_per_kg, is_promo } = parseInput(ChangePriceSchema, input);
    if (!(price_per_kg > 0)) throw new AppError(400, "INVALID_PRICE", "El precio de venta debe ser mayor que 0.");
    const offer = is_promo !== undefined && (await featureOn("offers")) ? { is_promo } : {};
    await callRpc(getServiceClient(), "set_product_price", { p_product_id: product_id, p_price: { price_per_kg, ...offer } }, z.unknown());

    revalidateAdmin();
    return { product_id };
  });
}

const ChangeUnitSchema = z.object({
  product_id: UuidSchema,
  /** Each left out = unchanged. */
  unit_price: UnitPriceSchema.optional(),
  offer: z.object({ units: z.number().int().min(2).max(100), price: UnitPriceSchema }).nullable().optional(),
  min_units: MinUnitsInputSchema.shape.min_units.optional(),
});

/** "Cambiar un precio" of goods sold by unit: price per unit, offer and minimum. No invoice, cost or stock. */
export async function changeUnitTerms(input: z.input<typeof ChangeUnitSchema>): Promise<ActionResult<{ product_id: string }>> {
  return action("admin/changeUnitTerms", "owner", async () => {
    await requireFeature("direct_price");
    await requireFeature("packaged_goods");
    const { product_id, unit_price, offer, min_units } = parseInput(ChangeUnitSchema, input);
    const db = getServiceClient();
    const price = {
      ...(unit_price === undefined ? {} : { unit_price }),
      ...(offer === undefined || !(await featureOn("offers")) ? {} : { offer }),
    };
    if (Object.keys(price).length > 0) await callRpc(db, "set_product_price", { p_product_id: product_id, p_price: price }, z.unknown());
    // null takes the minimum away: the generated type does not say so.
    if (min_units !== undefined) await callRpc(db, "set_min_units", { p_product_id: product_id, p_min_units: min_units as number }, z.unknown());

    revalidateAdmin();
    return { product_id };
  });
}

/** "Se vende por peso" and "Se vende por unidades" on a draft that was read the wrong way. */
export async function setDraftSoldBy(input: DraftSoldByInput): Promise<ActionResult<{ invoice_line_id: string }>> {
  return action("admin/setDraftSoldBy", "owner", async () => {
    await requireFeature("packaged_goods");
    const v = parseInput(DraftSoldByInputSchema, input);
    const args =
      v.sold_by === "unit"
        ? { p_invoice_line_id: v.invoice_line_id, p_sold_by: v.sold_by, p_units_per_case: v.units_per_case as number }
        : { p_invoice_line_id: v.invoice_line_id, p_sold_by: v.sold_by, p_total_weight_grams: v.total_weight_grams, p_category_bracket: v.category_bracket ?? "Otros" };
    const r = await callRpc(getServiceClient(), "set_draft_sold_by", args, DraftSoldByResultSchema);

    revalidateAdmin();
    return { invoice_line_id: r.invoice_line_id };
  });
}

const CloseLeftoversSchema = z.object({
  invoice_line_ids: z.array(UuidSchema).min(1).max(1000),
  /** null brings them back into the list. */
  reason: z.enum(["not_arrived", "entry_error", "cleared"]).nullable(),
});

/** Takes crates off the list of those still to unload, or brings them back. The stock never changes. */
export async function closeLeftovers(input: z.input<typeof CloseLeftoversSchema>): Promise<ActionResult<{ changed: number }>> {
  return action("admin/closeLeftovers", "owner", async () => {
    await requireFeature("purchase_check");
    const v = parseInput(CloseLeftoversSchema, input);
    const changed = await callRpc(getServiceClient(), "close_leftover_lines", { p_invoice_line_ids: v.invoice_line_ids, p_reason: v.reason as string }, DbInt);
    // Nothing changed: unloaded or gone meanwhile.
    if (changed === 0) throw rpcAppError("INVOICE_LINE_NOT_FOUND");

    revalidateAdmin();
    return { changed };
  });
}

const LinePriceRowsSchema = z.array(z.object({ id: DbId, products: z.object({ current_retail_price_per_kg: DbNum, unit_price: DbNum.nullish() }).nullable() }));

/** A line skipped as PRICE_CHANGED says the price the screen had and the one the shops have now. */
async function priceChangeWords(db: ServiceClient, ids: readonly string[], items: ReadonlyArray<{ invoice_line_id: string; price_was?: number | null }>): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const query = db.from("invoice_lines").select("id, products(current_retail_price_per_kg, unit_price)").in("id", [...ids]);
  const rows = readRows("invoice_lines.current_prices", LinePriceRowsSchema, await query);
  return new Map(
    rows.flatMap((row) => {
      const was = items.find((item) => item.invoice_line_id === row.id)?.price_was;
      const unit = row.products?.unit_price;
      const now = unit ?? row.products?.current_retail_price_per_kg;
      return was == null || now === undefined ? [] : [[row.id, `el precio cambió de ${formatPriceNumber(was)} a ${formatPriceNumber(now)} ${unit == null ? "€/kg" : "€/ud"}`] as const];
    }),
  );
}

/** "Corregir" -> delete one unposted unloading event. */
export async function undoUnloading(input: UndoUnloadingInput): Promise<ActionResult<{ invoice_line_id: string; crates_unloaded: number }>> {
  return action("admin/undoUnloading", "owner", async () => {
    const v = parseInput(UndoUnloadingInputSchema, input);
    const r = await callRpc(getServiceClient(), "delete_unloading_event", { p_event_id: v.unloading_event_id }, DeleteUnloadingResultSchema);
    if (!r.deleted) throw rpcAppError("UNLOADING_EVENT_NOT_FOUND");

    revalidateAdmin();
    return { invoice_line_id: r.invoice_line_id, crates_unloaded: r.crates_unloaded };
  });
}

export interface PublishDraftsResult {
  published: Array<{ invoice_line_id: string; product_id: string; grams_posted: number }>;
  skipped: Array<{ invoice_line_id: string; reason: PublishSkipReason; message: string }>;
}

/** "Approve & Push to All 3 Cajas" -> publish_invoice_lines (prices, OFERTA, images, ledger intake). */
export async function publishDrafts(input: z.input<typeof PublishDraftsActionSchema>): Promise<ActionResult<PublishDraftsResult>> {
  return action("admin/publishDrafts", "owner", async () => {
    const v = parseInput(PublishDraftsActionSchema, input, "Hay precios no válidos. Revisa las tarjetas marcadas.");
    // With "Ofertas" off a line by unit says nothing of offers either: the product keeps its own.
    const items = (await featureOn("offers"))
      ? v.items
      : (await keepOfferFlags(getServiceClient(), v.items)).map((item) => ("final_unit_price" in item ? { ...item, offer_units: undefined, offer_price: undefined } : item));
    const r = await callRpc(getServiceClient(), "publish_invoice_lines", { p_items: items }, PublishResultSchema);

    const changed = r.skipped.filter((s) => s.reason === "PRICE_CHANGED").map((s) => s.invoice_line_id);
    const words = await priceChangeWords(getServiceClient(), changed, v.items);
    revalidateAdmin();
    return {
      published: r.published.map((p) => ({ invoice_line_id: p.invoice_line_id, product_id: p.product_id, grams_posted: p.grams_posted })),
      skipped: r.skipped.map((s) => ({ invoice_line_id: s.invoice_line_id, reason: s.reason, message: words.get(s.invoice_line_id) ?? PUBLISH_SKIP_MESSAGES[s.reason] })),
    };
  });
}

const RequestIdSchema = z.object({ request_id: UuidSchema });

/**
 * "+ Add Manual Item" -> create_manual_item_once (draft line + one unloading event per shop).
 * The form sends one `request_id` per content, so a retry after a lost answer adds nothing.
 */
export async function createManualItem(input: (ManualItemInput | ManualUnitItemInput) & { request_id: string }): Promise<ActionResult<{ invoice_line_id: string; product_id: string }>> {
  return action("admin/createManualItem", "owner", async () => {
    await requireFeature("manual_items");
    const { request_id } = parseInput(RequestIdSchema, input);
    let payload;
    if ("sold_by" in input) {
      await requireFeature("packaged_goods");
      const v = parseInput(ManualUnitItemInputSchema, input);
      const offers = await featureOn("offers");
      payload = toCreateManualUnitPayload(offers ? v : { ...v, offer_units: undefined, offer_price: undefined });
    } else {
      const v = parseInput(ManualItemFormSchema, input);
      payload = toCreateManualItemPayload({ ...v, is_promo: v.is_promo && (await featureOn("offers")) });
    }
    const args = { p_request_id: request_id, p_payload: payload };
    const r = await callRpc(getServiceClient(), "create_manual_item_once", args, ManualItemResultSchema);

    revalidateAdmin();
    return { invoice_line_id: r.invoice_line_id, product_id: r.product_id };
  });
}
