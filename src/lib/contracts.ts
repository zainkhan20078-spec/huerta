import { z } from "zod";
import { MAX_COST_PER_KG, MAX_MARKUP_PERCENT, MAX_PRICE_PER_KG, MIN_MARKUP_PERCENT } from "./money";
import { saleItemTotal } from "./pos/sale-items";
import { DbInt, DbNum } from "./supabase/values";

/**
 * Shared wire contracts (Zod schemas + inferred types) used by BOTH client and server.
 * Every mutation that reaches the database is validated with one of these (or a
 * feature-local schema built from these) — see ARCHITECTURE.md §7.
 *
 * Feature modules keep their own private schemas in their own folders; only
 * cross-module contracts live here. Do not edit without updating ARCHITECTURE.md.
 */

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const SHOP_IDS = [1, 2, 3] as const;
export type ShopId = (typeof SHOP_IDS)[number];

export const ShopIdSchema = z.coerce
  .number()
  .int()
  .refine((n): n is ShopId => (SHOP_IDS as readonly number[]).includes(n), { message: "shop_id must be 1, 2 or 3" })
  .transform((n) => n as ShopId);

export function isShopId(n: unknown): n is ShopId {
  return typeof n === "number" && (SHOP_IDS as readonly number[]).includes(n);
}

/** The categories of weighed goods: what a screen offers unless it also handles goods sold by unit. */
export const CATEGORY_BRACKETS = ["Fruta", "Verdura", "Hortaliza", "Frutos Secos", "Otros"] as const;
/** Every category of the database. "Envasados" holds the packaged goods, sold by unit. */
export const ALL_CATEGORY_BRACKETS = [...CATEGORY_BRACKETS, "Envasados"] as const;
export type CategoryBracket = (typeof ALL_CATEGORY_BRACKETS)[number];
export const CategoryBracketSchema = z.enum(ALL_CATEGORY_BRACKETS);

/** weight: integer grams and €/kg. unit: whole units, cases of units_per_case and € per unit. Never both. */
export const SoldBySchema = z.enum(["weight", "unit"]);
export type SoldBy = z.infer<typeof SoldBySchema>;

/** IVA of a product or an invoice line, in %. The recargo that goes with it is in src/lib/money.ts. */
export const IVA_RATES = [4, 10, 21] as const;
export type IvaRate = (typeof IVA_RATES)[number];
export const IvaRateSchema = z.union([z.literal(4), z.literal(10), z.literal(21)]);

/**
 * The rate of a line that is sent to the database. The key left out = this screen does not ask about rates, and the
 * product keeps its own. null = it asked, and nobody has said: a new product that is not fruit, vegetables or greens
 * then has no rate, and publish_invoice_lines skips it (IVA_MISSING) until somebody does.
 */
const AskedIvaSchema = IvaRateSchema.nullable().optional();

/** What the paper says, whatever it is ("5 %"): kept beside the rate to ask about it. */
export const PrintedIvaSchema = z.number().min(0).max(99.9).nullable().optional();

/** Categories the AI invoice parser is asked for today. Subset of CATEGORY_BRACKETS. */
export const AI_CATEGORY_BRACKETS = ["Fruta", "Verdura", "Hortaliza", "Otros"] as const;
/** What a read line may carry: also "Envasados", which the reader is not asked for until packaged goods are received (I2). */
export const AiCategoryBracketSchema = z.enum([...AI_CATEGORY_BRACKETS, "Envasados"]);

export const PAYMENT_METHODS = ["cash", "card", "bizum"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PaymentMethodSchema = z.enum(PAYMENT_METHODS);
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  bizum: "Bizum",
};

export const MOVEMENT_TYPES = ["unloading", "sale", "transfer_in", "transfer_out", "spoilage", "count"] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const TRANSFER_STATUSES = ["pending", "approved", "rejected"] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const INVOICE_STATUSES = ["draft", "published"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const UuidSchema = z.uuid();

/** Grams are integers. 0 < g <= 100 kg per sale line (a full crate is ~5–20 kg). */
export const GramsSchema = z.number().int().positive().max(100_000);

/** €/kg retail price: 0..999.99 with at most 2 decimals. */
export const PricePerKgSchema = z
  .number()
  .min(0)
  .max(MAX_PRICE_PER_KG)
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, { message: "max 2 decimals" });

/** €/kg supplier cost: 0..999.9999 with at most 4 decimals. */
export const CostPerKgSchema = z
  .number()
  .min(0)
  .max(MAX_COST_PER_KG)
  .refine((n) => Math.abs(Math.round(n * 10_000) - n * 10_000) < 1e-4, { message: "max 4 decimals" });

export const MarkupPercentSchema = z
  .number()
  .min(MIN_MARKUP_PERCENT)
  .max(MAX_MARKUP_PERCENT)
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, { message: "max 2 decimals" });

export const CratesSchema = z.number().int().min(0).max(10_000);

/** Whole units on one line: 1..1000, as record_sale and record_spoilage accept. */
export const UnitsSchema = z.number().int().min(1).max(1000);

/** An amount of money: 0..99 999.99 € with at most 2 decimals. */
export const EurSchema = z
  .number()
  .min(0)
  .max(99_999.99)
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, { message: "max 2 decimals" });

/**
 * An amount somebody was asked for. A number, or null for "No lo sé". Leaving the key out is
 * an error: a figure nobody gave is never zero.
 */
export const AnsweredEurSchema = EurSchema.nullable();

/** "offer_units por offer_price": groups of N at that price, the rest at the unit price. Both or neither. */
const OfferFields = { offer_units: z.number().int().min(2).max(100).optional(), offer_price: EurSchema.optional() };

/** € for one unit: 0.01..999.99. */
export const UnitPriceSchema = PricePerKgSchema.min(0.01);
/** Units in a case: 1..10 000. Never guessed: a line without it is a draft that asks for it. */
export const UnitsPerCaseSchema = z.number().int().min(1).max(10_000);

/**
 * Offer and minimum as the owner sets them with goods sold by unit. Keys left out = they stay as they are. null = none. Send them
 * only when he has touched them: what is sent replaces what another device has changed meanwhile.
 */
const GoodsTermsFields = {
  offer_units: z.number().int().min(2).max(100).nullable().optional(),
  offer_price: EurSchema.min(0.01).nullable().optional(),
  /** "Compra" says when a shop has this many units or fewer. */
  min_units: z.number().int().min(0).max(100_000).nullable().optional(),
};
type OfferTerms = { offer_units?: number | null; offer_price?: number | null };
const wholeOffer = (v: OfferTerms) => (v.offer_units === undefined) === (v.offer_price === undefined) && (v.offer_units == null) === (v.offer_price == null);
const WHOLE_OFFER = { message: "an offer needs units and price" };

/** Most crates one till may ask for in a single transfer request. */
export const MAX_CRATES_PER_TRANSFER = 50;

/**
 * Upload limits shared by the browser (src/lib/client/*) and the AI routes. Vercel rejects
 * function request bodies over 4.5 MB before the function runs, so one request carries at
 * most 4 MB of files; bigger selections are sent as several requests.
 */
export const UPLOAD_LIMITS = {
  filesPerRequest: 8,
  bytesPerFile: 4 * 1024 * 1024,
  bytesPerRequest: 4 * 1024 * 1024,
} as const;

/** Most invoice lines the crate scan matches against; a longer id list restricts nothing. */
export const MAX_DRAFT_CANDIDATES = 200;

/** Browser timeout for the AI routes: their maxDuration (60 s) plus 5 s. */
export const AI_CLIENT_TIMEOUT_MS = 65_000;

// ---------------------------------------------------------------------------
// API error envelope (all route handlers) and server-action result (all actions)
// ---------------------------------------------------------------------------

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export const ApiErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string; fieldErrors?: Record<string, string[]> } };

// ---------------------------------------------------------------------------
// POS: sales (POST /api/pos/sales -> rpc record_sale)
// ---------------------------------------------------------------------------

/** What every till has sent since the first release. */
export const WeighedSaleItemSchema = z.object({
  product_id: UuidSchema,
  grams_sold: GramsSchema,
  /** €/kg shown on the POS when the item was weighed (snapshot). */
  price_per_kg: PricePerKgSchema,
});
export type WeighedSaleItem = z.infer<typeof WeighedSaleItemSchema>;

/** Packaged goods. The offer travels with the ticket, so a later change never touches what was charged. */
export const UnitSaleItemSchema = z
  .object({ product_id: UuidSchema, units_sold: UnitsSchema, unit_price: PricePerKgSchema, ...OfferFields })
  .refine((i) => (i.offer_units === undefined) === (i.offer_price === undefined), { message: "an offer needs units and price" });
export type UnitSaleItem = z.infer<typeof UnitSaleItemSchema>;

export const SaleItemInputSchema = z.union([WeighedSaleItemSchema, UnitSaleItemSchema]);
export type SaleItemInput = z.infer<typeof SaleItemInputSchema>;

export const RecordSaleRequestSchema = z.object({
  /** Client-generated UUID: the idempotency key for offline retries. */
  sale_id: UuidSchema,
  shop_id: ShopIdSchema,
  payment_method: PaymentMethodSchema,
  items: z.array(SaleItemInputSchema).min(1).max(200),
  /** ISO timestamp of the moment "Cobrar" was tapped (device clock). */
  sold_at: z.iso.datetime({ offset: true }),
  /** The device clock at this attempt: added when sending, never stored (src/lib/closing/clock.ts). */
  sent_at: z.iso.datetime({ offset: true }).optional(),
  /** What the tablet calls itself. Read once at most (tillName), so an odd one is no reason to refuse anything. */
  device_id: z.string().trim().min(1).max(64).optional().catch(undefined),
});
export type RecordSaleRequest = z.infer<typeof RecordSaleRequestSchema>;

/**
 * A sale being made now: it has an amount. Apart from RecordSaleRequestSchema, which also reads the
 * sales already stored on a tablet: one of those must stay in view, to be refused and discarded.
 */
export const NewSaleSchema = RecordSaleRequestSchema.refine((sale) => sale.items.some((item) => saleItemTotal(item) > 0), {
  message: "La venta no puede ser de 0,00 €",
  path: ["items"],
});

export const RecordSaleResponseSchema = z.object({
  sale_id: UuidSchema,
  total_amount: z.number(),
  duplicate: z.boolean(),
});
export type RecordSaleResponse = z.infer<typeof RecordSaleResponseSchema>;

// ---------------------------------------------------------------------------
// POS: transfer requests (POST /api/pos/transfers -> rpc request_stock_transfer)
// ---------------------------------------------------------------------------

export const TransferRequestInputSchema = z
  .object({
    /** Shop that GIVES the stock. */
    from_shop_id: ShopIdSchema,
    /** Shop that RECEIVES the stock (the requesting shop). */
    to_shop_id: ShopIdSchema,
    product_id: UuidSchema,
    crates_requested: z.number().int().min(1).max(MAX_CRATES_PER_TRANSFER),
  })
  .refine((v) => v.from_shop_id !== v.to_shop_id, { message: "from_shop_id and to_shop_id must differ", path: ["to_shop_id"] });
export type TransferRequestInput = z.infer<typeof TransferRequestInputSchema>;

export const StockTransferSchema = z.object({
  id: UuidSchema,
  from_shop_id: ShopIdSchema,
  to_shop_id: ShopIdSchema,
  product_id: UuidSchema,
  crates_requested: z.number().int(),
  /** One of the two, by how the product is sold. */
  grams_amount: z.number().int().nullable(),
  units_amount: z.number().int().nullish(),
  status: z.enum(TRANSFER_STATUSES),
  requested_at: z.string(),
  resolved_at: z.string().nullable(),
  requested_by: z.string().nullable(),
  resolution_note: z.string().nullable(),
});
export type StockTransfer = z.infer<typeof StockTransferSchema>;

export const TransferRequestResponseSchema = z.object({
  transfer: StockTransferSchema,
  /** true when an identical pending request from the last 2 minutes was returned instead. */
  duplicate: z.boolean(),
  notification: z.object({
    delivered: z.boolean(),
    channel: z.enum(["telegram", "whatsapp", "none"]),
    error: z.string().optional(),
  }),
});
export type TransferRequestResponse = z.infer<typeof TransferRequestResponseSchema>;

// ---------------------------------------------------------------------------
// Live catalog & inventory (POS grid, Stock Otras Tiendas)
// ---------------------------------------------------------------------------

export const ProductSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  category_bracket: CategoryBracketSchema,
  image_url: z.string().nullable(),
  default_crate_weight_grams: z.number().int(),
  current_retail_price_per_kg: DbNum,
  is_promo: z.boolean(),
  is_active: z.boolean(),
  updated_at: z.string(),
  /** Absent = "weight": the price is current_retail_price_per_kg and none of the fields below apply. */
  sold_by: SoldBySchema.optional(),
  units_per_case: z.number().int().nullish(),
  /** € per unit; current_retail_price_per_kg is then 0 and must not be shown. */
  unit_price: DbNum.nullish(),
  offer_units: z.number().int().nullish(),
  offer_price: DbNum.nullish(),
  /** At or below it "Compra" asks for more; null = nobody has set one. */
  min_units: z.number().int().nullish(),
});
export type Product = z.infer<typeof ProductSchema>;

/**
 * Only on a row whose stock is not current (a day without sales per product has passed):
 * `count` = show the last count and its date, `none` = show nothing. remaining_* is then "at most
 * this" and is never shown. shownStock() in src/lib/stock.ts turns a row into what a person sees.
 */
const StockBasisFields = {
  basis: z.enum(["count", "none"]).optional(),
  counted_at: z.string().optional(),
  counted_grams: DbInt.optional(),
  counted_units: DbInt.optional(),
  /** Quarters of a crate, as they were tapped; absent = counted in kilos or units. */
  counted_quarters: DbInt.optional(),
  /** Something was delivered or transferred in after that count. */
  arrived_since: z.boolean().optional(),
};

export const InventoryRowSchema = z.object({
  shop_id: ShopIdSchema,
  product_id: UuidSchema,
  remaining_grams: DbInt,
  remaining_crates: DbNum,
  ...StockBasisFields,
});
export type InventoryRow = z.infer<typeof InventoryRowSchema>;

/** The row of a product sold by unit. */
export const UnitInventoryRowSchema = z.object({
  shop_id: ShopIdSchema,
  product_id: UuidSchema,
  remaining_units: DbInt,
  ...StockBasisFields,
});
export type UnitInventoryRow = z.infer<typeof UnitInventoryRowSchema>;

// ---------------------------------------------------------------------------
// AI: POST /api/ai/parse-invoices
// ---------------------------------------------------------------------------

/** One extracted invoice line, exactly the fields required by the spec. */
export const ParsedInvoiceLineSchema = z.object({
  supplier_name: z.string(),
  raw_product_name: z.string(),
  normalized_product_name: z.string(),
  category_bracket: AiCategoryBracketSchema,
  brand_on_invoice: z.string().nullable(),
  crates_bought: z.number().int(),
  total_weight_kg: z.number(),
  cost_per_kg: z.number(),
  /** 35 % markup on the cost with IVA + recargo (applyMarkup); cost_per_kg stays as printed. */
  suggested_retail_price: z.number(),
  iva_percent: AskedIvaSchema,
  iva_printed: PrintedIvaSchema,
});
export type ParsedInvoiceLine = z.infer<typeof ParsedInvoiceLineSchema>;

/** A read line of goods by the case: the paper gives no weight. */
export const ParsedUnitLineSchema = ParsedInvoiceLineSchema.omit({ total_weight_kg: true, cost_per_kg: true, suggested_retail_price: true }).extend({
  /** null = not printed. */
  units_per_case: UnitsPerCaseSchema.nullable(),
  /** What the whole line cost, as printed. */
  line_amount: z.number().min(0).max(99_999_999.99),
  /** null while the case size or the rate is not known. */
  suggested_unit_price: UnitPriceSchema.nullable(),
});
export type ParsedUnitLine = z.infer<typeof ParsedUnitLineSchema>;

export const ParseInvoicesResponseSchema = z.object({
  invoices: z.array(
    z.object({
      invoice_id: UuidSchema,
      supplier_name: z.string(),
      invoice_number: z.string().nullable(),
      duplicate: z.boolean(),
      source_files: z.array(z.string()),
      lines: z.array(
        ParsedInvoiceLineSchema.extend({
          invoice_line_id: UuidSchema,
          product_id: UuidSchema,
          needs_review: z.boolean(),
          review_reasons: z.array(z.string()),
        }),
      ),
    }),
  ),
  /** Files that could not be read; the rest were still processed. */
  errors: z.array(z.object({ file: z.string(), code: z.string(), message: z.string() })),
});
export type ParseInvoicesResponse = z.infer<typeof ParseInvoicesResponseSchema>;

// ---------------------------------------------------------------------------
// AI: POST /api/ai/analyze-crate-photo
// ---------------------------------------------------------------------------

export const AnalyzeCratePhotoResponseSchema = z.object({
  matched_invoice_line_id: UuidSchema.nullable(),
  /** 0..1 */
  confidence_score: z.number().min(0).max(1),
  detected_crate_count: z.number().int().min(0),
  detected_crate_brand: z.string().nullable(),
  detected_produce: z.string().nullable(),
  /** crates_bought − crates_unloaded of the matched line (null when unmatched). */
  remaining_unallocated_crates: z.number().int().nullable(),
  needs_shop_selection: z.literal(true),
  /** Storage path/URL of the raw unloading photo (private bucket) to attach to the unloading_event. */
  photo_url: z.string().nullable(),
  /** Public URL of the cropped 4:3 product image proposed as the POS button image. */
  product_image_url: z.string().nullable(),
  /** Candidate lines considered, best first (for the manual pick list when confidence is low). */
  candidates: z.array(
    z.object({
      invoice_line_id: UuidSchema,
      product_name: z.string(),
      brand_name: z.string().nullable(),
      remaining_unallocated_crates: z.number().int(),
      score: z.number().min(0).max(1),
    }),
  ),
});
export type AnalyzeCratePhotoResponse = z.infer<typeof AnalyzeCratePhotoResponseSchema>;

// ---------------------------------------------------------------------------
// Admin server actions (src/app/admin/unloading/actions.ts)
// ---------------------------------------------------------------------------

export const ConfirmUnloadingInputSchema = z.object({
  invoice_line_id: UuidSchema,
  shop_id: ShopIdSchema,
  confirmed_crates: z.number().int().min(1).max(10_000),
  ai_detected_crates: z.number().int().min(0).max(10_000).nullable(),
  photo_url: z.string().max(1024).nullable(),
  product_image_url: z.string().max(1024).nullable(),
});
export type ConfirmUnloadingInput = z.infer<typeof ConfirmUnloadingInputSchema>;

export const PublishItemSchema = z.object({
  invoice_line_id: UuidSchema,
  markup_percent: MarkupPercentSchema,
  final_retail_price_per_kg: PricePerKgSchema,
  is_promo: z.boolean(),
  /** The rate chosen on the card; the product has it from then on. Left out = the line's own. */
  iva_percent: IvaRateSchema.optional(),
  /**
   * The product's price on the screen when he decided; null = it had none. If it is another by now the line stays a
   * draft (PRICE_CHANGED). Left out = not compared.
   */
  price_was: PricePerKgSchema.nullable().optional(),
});
/** The same for a line of goods sold by unit. */
export const PublishUnitItemSchema = PublishItemSchema.omit({ final_retail_price_per_kg: true })
  .extend({
    final_unit_price: UnitPriceSchema,
    /** Left out = the line's own. Without one anywhere the line stays a draft (CASE_SIZE_MISSING). */
    units_per_case: UnitsPerCaseSchema.optional(),
    ...GoodsTermsFields,
  })
  .refine(wholeOffer, WHOLE_OFFER);
export type PublishUnitItem = z.infer<typeof PublishUnitItemSchema>;
export const PublishDraftsInputSchema = z.object({
  items: z
    .array(z.union([PublishItemSchema, PublishUnitItemSchema]))
    .min(1)
    .max(500),
});
export type PublishDraftsInput = z.infer<typeof PublishDraftsInputSchema>;

export const ManualItemInputSchema = z.object({
  product_name: z.string().trim().min(2).max(80),
  category_bracket: CategoryBracketSchema,
  cost_per_kg: CostPerKgSchema,
  total_weight_kg: z.number().positive().max(100_000),
  /** Optional explicit crate weight; defaults to total weight / total crates. */
  crate_weight_kg: z.number().positive().max(1_000).nullable(),
  crates_by_shop: z.object({ "1": CratesSchema, "2": CratesSchema, "3": CratesSchema }),
  markup_percent: MarkupPercentSchema,
  final_retail_price_per_kg: PricePerKgSchema,
  is_promo: z.boolean(),
  supplier_name: z.string().trim().max(120).nullable(),
  iva_percent: AskedIvaSchema,
});
export type ManualItemInput = z.infer<typeof ManualItemInputSchema>;

/** "Añadir a mano", "Por unidades". The category is "Envasados" and is not asked. The payload of create_manual_item takes it as it is. */
export const ManualUnitItemInputSchema = z
  .object({
    sold_by: z.literal("unit"),
    product_name: ManualItemInputSchema.shape.product_name,
    units_per_case: UnitsPerCaseSchema,
    /** As on the invoice, without IVA and recargo. */
    cost_per_case: EurSchema,
    crates_by_shop: ManualItemInputSchema.shape.crates_by_shop,
    markup_percent: MarkupPercentSchema,
    final_unit_price: UnitPriceSchema,
    is_promo: z.boolean(),
    supplier_name: ManualItemInputSchema.shape.supplier_name,
    iva_percent: AskedIvaSchema,
    ...GoodsTermsFields,
  })
  .refine(wholeOffer, WHOLE_OFFER);
export type ManualUnitItemInput = z.infer<typeof ManualUnitItemInputSchema>;

/** Arguments of rpc set_min_units(); null takes the minimum away. */
export const MinUnitsInputSchema = z.object({ product_id: UuidSchema, min_units: z.number().int().min(0).max(100_000).nullable() });

/** Arguments of rpc set_draft_sold_by(): "Se vende por peso" and "Se vende por unidades" on a draft that was read the wrong way. */
export const DraftSoldByInputSchema = z.discriminatedUnion("sold_by", [
  /** units_per_case null: nobody has said yet, and the line asks for it. */
  z.object({ sold_by: z.literal("unit"), invoice_line_id: UuidSchema, units_per_case: UnitsPerCaseSchema.nullable() }),
  /** Without a category it is "Otros". */
  z.object({ sold_by: z.literal("weight"), invoice_line_id: UuidSchema, total_weight_grams: z.number().int().min(1).max(100_000_000), category_bracket: z.enum(CATEGORY_BRACKETS).optional() }),
]);
export type DraftSoldByInput = z.infer<typeof DraftSoldByInputSchema>;
/** `changed`: the lines that are sold another way now. The other drafts of a product nobody has published go with it, and ask for their case or weight. */
export const DraftSoldByResultSchema = z.object({ invoice_line_id: UuidSchema, product_id: UuidSchema, sold_by: SoldBySchema, changed: z.array(UuidSchema) });
