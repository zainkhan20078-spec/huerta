import { z } from "zod";
import { AnsweredEurSchema, EurSchema, GramsSchema, PricePerKgSchema, ShopIdSchema, UnitsSchema, UuidSchema } from "@/lib/contracts";
import type { FeatureKey } from "@/lib/features/registry";
import { ShownSchema } from "./types";

/**
 * Everything a tablet queues, except sales: waste, counts, scale totals, the drawer, prices put
 * in the scales, "Terminar". One route (POST /api/pos/events) and one RPC (submit_till_event)
 * take them all; each kind is one SQL function, private.apply_<kind>.
 *
 * The tablet stores a TillEvent. Each attempt sends a TillEventRequest: the same entry plus what
 * is only true at that moment. A retry gets the first answer again; the same id with another
 * payload is EVENT_ID_CONFLICT. Client-safe.
 */

const DaySchema = z.iso.date();
/** The format alone allows any number of decimals. */
const InstantSchema = z.iso.datetime({ offset: true }).max(40);

/** Exactly one of grams and units, by how the product is sold. */
const oneQuantity = (v: { grams?: number; units?: number }) => (v.grams === undefined) !== (v.units === undefined);
const ONE_QUANTITY = { message: "grams or units, one of the two" };

export const WastePayloadSchema = z
  .object({
    product_id: UuidSchema,
    grams: GramsSchema.optional(),
    units: UnitsSchema.optional(),
    /** How it was entered: crates are an estimate, typed is a weight written by hand. */
    entry: z.enum(["scale", "typed", "crates", "units"]),
    answers: z.object({ over_stock: z.literal("yes").optional() }).optional(),
  })
  .refine(oneQuantity, ONE_QUANTITY);

export const CountItemSchema = z
  .object({
    /** Its own id: one entry carries several counts. */
    id: UuidSchema,
    product_id: UuidSchema,
    counted_at: InstantSchema,
    /** 0 = "Nada". A product nobody counted is not in the list. */
    grams: z.number().int().min(0).max(5_000_000).optional(),
    units: z.number().int().min(0).max(100_000).optional(),
    /** Quarters of a crate, when it was counted by eye. */
    quarters: z.number().int().min(0).max(400).optional(),
    answers: z.object({ far_off: z.literal("yes").optional() }).optional(),
  })
  .refine(oneQuantity, ONE_QUANTITY);

export const CountsPayloadSchema = z.object({
  /** closing: the count of that day's closing. anytime: a count in the middle of a day. */
  context: z.enum(["closing", "anytime"]),
  /** The list the closing screen showed; the first count of a closing fixes it for everybody. */
  list: z.array(UuidSchema).max(50).optional(),
  items: z.array(CountItemSchema).min(1).max(500),
});

export const ScaleRowSchema = z
  .object({
    /** Left out: the scale sold it and Huerta does not know what it is. It is money of the day, and in no product and no stock. */
    product_id: UuidSchema.optional(),
    /** The scale's own code, once in each paper; linked to the product for that shop from then on, or to none without a product. */
    code: z.string().trim().min(1).max(20).optional(),
    plu: z.string().trim().min(1).max(20).optional(),
    name: z.string().trim().min(1).max(80).optional(),
    grams: z.number().int().min(1).max(100_000_000).optional(),
    units: z.number().int().min(1).max(100_000).optional(),
    amount: EurSchema,
    operations: z.number().int().min(1).max(100_000).optional(),
  })
  .refine(oneQuantity, ONE_QUANTITY);

/**
 * The printed totals first, then the rows: they are booked only when they match, and are the takings of that scale
 * (productsProblem() in questions.ts). Only the owner sends them, for a paper that holds one day: never with `deducts`.
 */
export const ScaleProductsSchema = z.object({
  articles: z.number().int().min(1).max(1000),
  grams: z.number().int().min(0).max(100_000_000).optional(),
  amount: EurSchema,
  no_product: EurSchema.optional(),
  returns: EurSchema.optional(),
  discounts: EurSchema.optional(),
  rows: z.array(ScaleRowSchema).min(1).max(1000),
});

const ScaleNoSchema = z.number().int().min(1).max(9);

export const ScaleSchema = z.union([
  /** "Hoy no se usó". A blank is never this. */
  z.object({ scale_no: ScaleNoSchema, unused: z.literal(true) }),
  z.object({
    scale_no: ScaleNoSchema,
    /** Takings after discounts, as printed. It may still hold the day before: see deducts. */
    printed_total: EurSchema,
    /** "¿Has borrado ya el total del día en la balanza?" */
    was_reset: z.boolean(),
    /** Answers `not_reset`: the total of the last closing is still inside and is taken off. */
    deducts: z.boolean().optional(),
    /**
     * With `deducts`: the day of the total the person was shown (Question `not_reset`, data.day). A total of a later day may have
     * arrived meanwhile: without this the server cannot tell that the answer was about another one.
     */
    deducts_day: DaySchema.optional(),
    products: ScaleProductsSchema.optional(),
  }),
]);

export const ScaleSalesPayloadSchema = z.object({
  /** Earlier than the entry's day when one total covers several days. */
  day_from: DaySchema,
  /** The booking this one takes the place of. */
  replaces: UuidSchema.optional(),
  /** Every scale of the shop: one left out that was used last time is a question, not a zero. */
  scales: z.array(ScaleSchema).min(1).max(9),
  answers: z
    .object({
      skipped_day: z.literal("only_today").optional(),
      /** "Sí, hoy y ayer" is no answer of its own: the scale then `deducts`, or day_from moves. */
      includes_previous: z.literal("only_today").optional(),
      repeat: z.literal("yes_today").optional(),
      much_higher: z.literal("yes").optional(),
      much_lower: z.literal("yes").optional(),
      scale_missing: z.literal("gone").optional(),
      unexplained: z.literal("accept").optional(),
      mixed: z.literal("different_sales").optional(),
      /** For an evening typed after a later one: whether that later paper holds this total too, or was cleared before it. */
      later_total: z.enum(["includes_this", "only_its_own"]).optional(),
    })
    .optional(),
});

export const CashCountPayloadSchema = z.object({
  /** Each one must be there: an amount, or null for "No lo sé" and for the two answers that are no number. */
  opening_float: AnsweredEurSchema,
  /** Filled in, not typed: it follows the count of the evening before. opening_float is null. */
  opening_filled: z.literal(true).optional(),
  /** "Según los tickets": the server adds them up at every look. bizum_total is null. */
  bizum_by_tickets: z.literal(true).optional(),
  /** Another version of that count, with the same money counted: the Bizum is added. counted_at is then that count's. */
  corrects: UuidSchema.optional(),
  /** Another tablet did not answer: was it used after its last word? And when that was said. */
  others_used: z.boolean().optional(),
  others_at: InstantSchema.optional(),
  /** The owner's session in which that was said (actorOf). Without it the answer is the shop's. */
  answered_in: UuidSchema.optional(),
  /** When the card's total and the Bizum were typed: what was paid that way later is not in them. */
  card_at: InstantSchema.optional(),
  bizum_at: InstantSchema.optional(),
  /** The first pile: cash taken between it and counted_at may be in the count or not. */
  counting_from: InstantSchema.optional(),
  card_total: AnsweredEurSchema,
  bizum_total: AnsweredEurSchema,
  float_left: AnsweredEurSchema,
  counted: EurSchema,
  /**
   * When the money was counted: the last key of "Contado". Sales after it are not in the sum. A version made
   * later, with the Bizum that was missing, repeats it.
   */
  counted_at: InstantSchema,
  /** Only in a shop with neither till nor scale totals. */
  typed_takings: EurSchema.optional(),
  /** The sum as the person saw it. */
  shown: ShownSchema.optional(),
});

export const CASH_REASONS = {
  out: ["supplier", "expense", "withdrawal", "other"],
  in: ["change_added", "other"],
} as const;

export const CashMovementPayloadSchema = z.union([
  z.object({ direction: z.literal("out"), reason: z.enum(CASH_REASONS.out), amount: EurSchema.min(0.01) }),
  z.object({ direction: z.literal("in"), reason: z.enum(CASH_REASONS.in), amount: EurSchema.min(0.01) }),
  /** Takes another movement back; both stay visible. */
  z.object({ cancels: UuidSchema }),
]);

/** A price exactly as the tablet showed it, so one published meanwhile stays "new". */
export const ShownPriceSchema = z
  .object({
    product_id: UuidSchema,
    price_per_kg: PricePerKgSchema.optional(),
    unit_price: PricePerKgSchema.optional(),
    offer_units: z.number().int().min(2).max(100).optional(),
    offer_price: EurSchema.optional(),
  })
  .refine((p) => (p.price_per_kg === undefined) !== (p.unit_price === undefined), { message: "price_per_kg or unit_price, one of the two" })
  .refine((p) => (p.offer_units === undefined) === (p.offer_price === undefined) && (p.offer_units === undefined || p.unit_price !== undefined), { message: "an offer has its units and its price, and only goods by unit have one" });

export const PricesSetPayloadSchema = z.object({
  prices: z
    .array(ShownPriceSchema)
    .min(1)
    .max(1000)
    .refine((prices) => new Set(prices.map((p) => p.product_id)).size === prices.length, { message: "each product once" }),
});

/** The shop has closed. The tablet sends it behind the entry that fills the last gap, or at "Terminar". */
export const DayFinishPayloadSchema = z.object({});

const envelope = {
  event_id: UuidSchema,
  shop_id: ShopIdSchema,
  /** The business day it is about; `occurred_at` is when it was done. */
  day: DaySchema,
  occurred_at: InstantSchema,
  /** What the tablet calls itself. Read once at most (tillName), so an odd one is no reason to refuse anything. */
  device_id: z.string().trim().min(1).max(64).optional().catch(undefined),
};

/** What a tablet says of itself: everything it made before `as_of` (the shop's time) is on the server, except what it still has of `days`. */
export const WaitingSchema = z.object({ as_of: InstantSchema, days: z.array(DaySchema).max(60) });
export type Waiting = z.infer<typeof WaitingSchema>;

/** Known only when sending, so never stored and never part of what a retry must repeat. */
const attempt = {
  /** What the tablet's clock reads, to put its times right by. Left out where they are right and the clock may not be. */
  sent_at: InstantSchema.optional(),
  /** Sales still waiting on this tablet: with any, the drawer gets no verdict. */
  unsent_sales: z.number().int().min(0).max(100_000),
  /** With a count: besides itself. The route tells the database (rpc till_seen). */
  waiting: WaitingSchema.optional(),
};

const wasteEvent = z.object({ ...envelope, kind: z.literal("waste"), payload: WastePayloadSchema });
const countsEvent = z.object({ ...envelope, kind: z.literal("counts"), payload: CountsPayloadSchema });
const scaleSalesEvent = z.object({ ...envelope, kind: z.literal("scale_sales"), payload: ScaleSalesPayloadSchema });
const cashCountEvent = z.object({ ...envelope, kind: z.literal("cash_count"), payload: CashCountPayloadSchema });
const cashMovementEvent = z.object({ ...envelope, kind: z.literal("cash_movement"), payload: CashMovementPayloadSchema });
const pricesSetEvent = z.object({ ...envelope, kind: z.literal("prices_set"), payload: PricesSetPayloadSchema });
const dayFinishEvent = z.object({ ...envelope, kind: z.literal("day_finish"), payload: DayFinishPayloadSchema });

/** What the tablet keeps until the server has answered. */
export const TillEventSchema = z.discriminatedUnion("kind", [
  wasteEvent,
  countsEvent,
  scaleSalesEvent,
  cashCountEvent,
  cashMovementEvent,
  pricesSetEvent,
  dayFinishEvent,
]);
export type TillEvent = z.infer<typeof TillEventSchema>;
export type TillEventKind = TillEvent["kind"];
export type TillEventPayload<K extends TillEventKind> = Extract<TillEvent, { kind: K }>["payload"];

/** Body of POST /api/pos/events. The server adds who is asking (staff or owner) from the session. */
export const TillEventRequestSchema = z.discriminatedUnion("kind", [
  wasteEvent.extend(attempt),
  countsEvent.extend(attempt),
  scaleSalesEvent.extend(attempt),
  cashCountEvent.extend(attempt),
  cashMovementEvent.extend(attempt),
  pricesSetEvent.extend(attempt),
  dayFinishEvent.extend(attempt),
]);
export type TillEventRequest = z.infer<typeof TillEventRequestSchema>;

/** Body of POST /api/pos/cash-preview: the count as it would be sent. The answer is a CashResult, and nothing is stored. */
export const CashPreviewRequestSchema = cashCountEvent.extend(attempt);

/**
 * The switch an entry belongs to. For the route:
 *   await requireFeatureAt(eventFeature(event), event.shop_id, occurredAt);
 * with the time put right (correctedTime), so what was noted before the switch went off arrives.
 */
export function eventFeature(event: Pick<TillEvent, "kind" | "payload">): FeatureKey {
  switch (event.kind) {
    case "waste":
      return "waste";
    case "counts":
      // "Contar envasados", at any time of the day, comes with the packaged goods.
      return "context" in event.payload && event.payload.context === "anytime" ? "packaged_goods" : "shelf_count";
    case "scale_sales":
      return "scale_sales";
    case "cash_count":
    case "cash_movement":
      return "cash_count";
    case "prices_set":
      return "scale_price_list";
    case "day_finish":
      return "close_shop";
  }
}

/** 200: jsonb of submit_till_event(). `result` depends on the kind. */
export const TillEventAnswerSchema = z.object({ event_id: UuidSchema, duplicate: z.boolean(), result: z.unknown() });
export type TillEventAnswer = z.infer<typeof TillEventAnswerSchema>;

export const QUESTION_IDS = [
  "over_stock",
  "far_off",
  "replace",
  "mixed",
  "skipped_day",
  "not_reset",
  "repeat",
  "unexplained",
  "scale_missing",
  "includes_previous",
  "much_higher",
  "much_lower",
  "later_total",
] as const;
export type QuestionId = (typeof QUESTION_IDS)[number];

/** `error.details` of a 409 ANSWER_NEEDED: something only a person can say. Nothing was written. */
export const QuestionSchema = z.object({ question: z.enum(QUESTION_IDS), data: z.record(z.string(), z.unknown()) });
export type Question = z.infer<typeof QuestionSchema>;

/** The error code that carries a question. */
export const ANSWER_NEEDED = "ANSWER_NEEDED";

export type EntryOutcome = "done" | "retry" | "auth" | "question" | "refused";

/**
 * What to do with an entry after an answer (no answer at all is always a retry):
 *   done      2xx, a repeated delivery included
 *   auth      401: stop everything, the PIN session must be renewed
 *   question  keep it as "Falta una respuesta" and send it again, same id, with `answers`
 *   retry     408, 425, 429 and 5xx
 *   refused   any other 4xx: "No se pudo guardar", with the reason, to correct or remove
 */
export function classifyEventAnswer(status: number, code: string | null): EntryOutcome {
  if (status >= 200 && status < 300) return "done";
  if (status === 401) return "auth";
  if (code === ANSWER_NEEDED) return "question";
  if (status === 408 || status === 425 || status === 429 || status >= 500) return "retry";
  return status >= 400 ? "refused" : "retry";
}

/** The entry this one refers to: it waits for that one, or it would be refused for something not there yet. */
export function dependsOn(event: TillEvent): string | null {
  if (event.kind === "cash_movement" && "cancels" in event.payload) return event.payload.cancels;
  if (event.kind === "scale_sales") return event.payload.replaces ?? null;
  return null;
}
