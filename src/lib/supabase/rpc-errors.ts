import { z } from "zod";
import { CRATE_WEIGHT_RANGE } from "../crates";
import { AppError } from "../errors";
import { formatCount, formatCratesCount, formatInt, formatKg, formatStockKg, gramsToCrates, UNIT_WORDS } from "../money";
import type { Database } from "./database.types";
import { DbError, readRows } from "./read";
import type { ServiceClient } from "./server";

/**
 * Every RPC goes through callRpc(): it maps the database's error contract to AppError
 * (expected, user-facing) or DbError (unexpected), and Zod-parses the result.
 *
 * Contract (supabase/migrations, ARCHITECTURE.md §3.6): functions fail with
 *   raise exception '<CODE>' using detail = '…', errcode = 'P0001';
 * which PostgREST surfaces as { code: "P0001", message: "<CODE>" }.
 *
 * Status rule: missing row 404, state conflict 409, invalid input or business rule 422, and 503
 * for something only a newer database knows.
 * Never 401: the till treats 401 as "session expired" (src/lib/offline/sale-queue.ts).
 */

/** Exactly the codes the migrations raise (tests/lib/supabase/rpc-errors.test.ts checks it). */
export const RPC_ERROR_CODES = [
  "ANSWER_NEEDED",
  "CASH_COUNT_NOT_FOUND",
  "CASH_COUNT_TAKEN_BACK",
  "CASH_MOVEMENT_NOT_FOUND",
  "COUNT_NOT_FOUND",
  "CRATES_EXCEED_REMAINING",
  "CRATE_WEIGHT_INVALID",
  "DAY_HAS_TICKETS",
  "DAY_NOT_ALLOWED",
  "ENTRY_DAY_NOT_ALLOWED",
  "ENTRY_TOO_OLD",
  "EVENT_ID_CONFLICT",
  "INVALID_PAYLOAD",
  "INVOICE_LINE_NOT_FOUND",
  "INVOICE_LINE_NOT_PUBLISHED",
  "INVOICE_LINE_PUBLISHED",
  "LEDGER_APPEND_ONLY",
  "OFFER_DEARER",
  "OWNER_ONLY",
  "PIN_ATTEMPT_NOT_FOUND",
  "PRODUCT_UNIT_FIXED",
  "PRODUCT_UNIT_IN_DRAFT",
  "SALE_ID_CONFLICT",
  "SALE_TOO_OLD",
  "SCALE_DAY_HAS_TICKETS",
  "SCALE_TOTALS_MISMATCH",
  "SCALE_TOTAL_IN_USE",
  "SCALE_TOTAL_NOT_FOUND",
  "SETTINGS_CONFLICT",
  "SHOP_NOT_FOUND",
  "SPOILAGE_ID_CONFLICT",
  "SPOILAGE_NOT_FOUND",
  "TRANSFER_ALREADY_APPROVED",
  "TRANSFER_ALREADY_REJECTED",
  "TRANSFER_ALREADY_RESOLVED",
  "TRANSFER_EXCEEDS_STOCK",
  "TRANSFER_NOT_FOUND",
  "UNKNOWN_EVENT",
  "UNKNOWN_PRODUCT",
  "UNLOADING_ALREADY_POSTED",
  "UNLOADING_EVENT_IMMUTABLE",
  "UNLOADING_EVENT_NOT_FOUND",
] as const;

export type RpcErrorCode = (typeof RPC_ERROR_CODES)[number];

export interface RpcErrorEntry {
  /** 503 only for what a newer database would accept: the tablet keeps it and tries again. */
  status: 403 | 404 | 409 | 422 | 503;
  message: string;
  /** The error's DETAIL is JSON for the client (AppError.details), not a line for the log. */
  detailForClient?: true;
}

export const RPC_ERRORS = {
  /** details: QuestionSchema (src/lib/closing/events.ts). Nothing was written. */
  ANSWER_NEEDED: { status: 409, message: "Falta una respuesta antes de guardarlo.", detailForClient: true },
  CASH_COUNT_NOT_FOUND: { status: 404, message: "Ese recuento de la caja ya no existe. Actualiza la pantalla." },
  CASH_COUNT_TAKEN_BACK: { status: 409, message: "El encargado ha anulado ese recuento. Cuenta el dinero otra vez." },
  CASH_MOVEMENT_NOT_FOUND: { status: 404, message: "Ese apunte ya no existe. Actualiza la pantalla." },
  COUNT_NOT_FOUND: { status: 404, message: "Ese recuento ya no existe. Actualiza la pantalla." },
  CRATE_WEIGHT_INVALID: { status: 422, message: `El peso por caja tiene que estar ${CRATE_WEIGHT_RANGE}.` },
  CRATES_EXCEED_REMAINING: { status: 422, message: "No quedan tantas cajas pendientes en esa factura. Baja el número de cajas." },
  DAY_HAS_TICKETS: { status: 409, message: "Ese día tiene tickets: la tienda abrió. Actualiza la pantalla." },
  DAY_NOT_ALLOWED: { status: 422, message: "Ese día todavía no ha llegado." },
  ENTRY_DAY_NOT_ALLOWED: { status: 422, message: "Ese día ya no se puede cambiar desde aquí." },
  ENTRY_TOO_OLD: { status: 422, message: "Se apuntó hace demasiados días y ya no se puede guardar." },
  EVENT_ID_CONFLICT: { status: 409, message: "Esto ya se guardó con otros datos." },
  INVALID_PAYLOAD: { status: 422, message: "Los datos no son válidos. Revísalos e inténtalo de nuevo." },
  INVOICE_LINE_NOT_FOUND: { status: 404, message: "Esa línea de factura ya no existe. Actualiza la pantalla." },
  INVOICE_LINE_NOT_PUBLISHED: { status: 409, message: "Esa línea todavía no está publicada." },
  INVOICE_LINE_PUBLISHED: { status: 409, message: "Esa línea ya está publicada y no se puede cambiar." },
  LEDGER_APPEND_ONLY: { status: 409, message: "Los movimientos de stock no se pueden cambiar ni borrar." },
  OFFER_DEARER: { status: 422, message: "La oferta sale más cara que las unidades sueltas." },
  OWNER_ONLY: { status: 403, message: "Ese total se guardó otro día: solo lo cambia el encargado." },
  PRODUCT_UNIT_FIXED: { status: 409, message: "Ya se ha publicado: no puede pasar de peso a unidades ni al revés." },
  PRODUCT_UNIT_IN_DRAFT: { status: 409, message: "Ese producto ya espera su precio y se vende de la otra forma. Elige la misma: por peso o por unidades." },
  PIN_ATTEMPT_NOT_FOUND: { status: 404, message: "Ese intento de PIN ya no existe. Vuelve a introducir el PIN." },
  SALE_ID_CONFLICT: { status: 409, message: "Este identificador de venta ya existe en otra tienda." },
  SALE_TOO_OLD: { status: 422, message: "La venta tiene más de 30 días y no se puede registrar." },
  SCALE_DAY_HAS_TICKETS: { status: 409, message: "Ese día también vendió la tablet: el total de la balanza lo apunta el encargado." },
  SCALE_TOTALS_MISMATCH: { status: 422, message: "No coincide con el papel. No se ha guardado nada." },
  SCALE_TOTAL_IN_USE: { status: 409, message: "El cierre siguiente de esa balanza resta un total anterior y no cuadra con este. Corrige primero el siguiente." },
  SCALE_TOTAL_NOT_FOUND: { status: 404, message: "Ese total de la balanza ya no está. Actualiza la pantalla." },
  SETTINGS_CONFLICT: { status: 409, message: "Las funciones han cambiado en otro dispositivo. Revísalas y vuelve a intentarlo." },
  SHOP_NOT_FOUND: { status: 404, message: "La tienda no existe o está desactivada." },
  SPOILAGE_ID_CONFLICT: { status: 409, message: "Esta merma ya se registró con otros datos. Vuelve a pesar y regístrala de nuevo." },
  SPOILAGE_NOT_FOUND: { status: 404, message: "Esa merma ya no existe. Actualiza la pantalla." },
  TRANSFER_ALREADY_APPROVED: { status: 409, message: "Ese traspaso ya estaba aprobado." },
  TRANSFER_ALREADY_REJECTED: { status: 409, message: "Ese traspaso ya estaba rechazado." },
  TRANSFER_ALREADY_RESOLVED: { status: 409, message: "Ese traspaso ya está resuelto." },
  TRANSFER_EXCEEDS_STOCK: { status: 422, message: "La tienda que da no tiene tanto stock." },
  TRANSFER_NOT_FOUND: { status: 404, message: "Esa solicitud de traspaso ya no existe." },
  UNKNOWN_EVENT: { status: 503, message: "El servidor todavía no conoce este apunte. Se guardará solo cuando se actualice." },
  UNKNOWN_PRODUCT: { status: 404, message: "El producto ya no existe. Actualiza la pantalla." },
  UNLOADING_ALREADY_POSTED: { status: 409, message: "Esa descarga ya está en el stock y no se puede deshacer." },
  UNLOADING_EVENT_IMMUTABLE: { status: 409, message: "Esa descarga ya no se puede modificar." },
  UNLOADING_EVENT_NOT_FOUND: { status: 404, message: "Esa descarga ya no existe. Actualiza la pantalla." },
} as const satisfies Record<RpcErrorCode, RpcErrorEntry>;

/** What SCALE_TOTALS_MISMATCH carries in its `detail`: which sum of which scale is more than 1 % away from the paper. */
export const ScaleMismatchSchema = z.object({ scale_no: z.number().int(), what: z.enum(["articles", "amount", "weight"]) });
const MISMATCH_WORDS = { articles: "faltan o sobran artículos", amount: "no salen los euros", weight: "no salen los kilos" } as const;

/** TRANSFER_EXCEEDS_STOCK for goods sold by unit. */
export const UnitTransferShortfallSchema = z.object({
  shop: z.string(),
  product: z.string(),
  available_units: z.number().int(),
  requested_units: z.number().int(),
  units_per_case: z.number().int().positive().nullable(),
});

/** The figures TRANSFER_EXCEEDS_STOCK carries in its `detail`. */
export const TransferShortfallSchema = z.object({
  shop: z.string(),
  product: z.string(),
  available_grams: z.number().int(),
  requested_grams: z.number().int(),
  crate_grams: z.number().int().positive(),
});
export type TransferShortfall = z.infer<typeof TransferShortfallSchema>;
export type AnyTransferShortfall = TransferShortfall | z.infer<typeof UnitTransferShortfallSchema>;

const CrateDetailSchema = z.object({ product: z.string(), crate_grams: z.number() });

/** An amount in crates: "1 caja". */
function inCrates(grams: number, crateGrams: number): string {
  return formatCratesCount(gramsToCrates(grams, crateGrams));
}

/** Codes whose message states figures the database sends as JSON in `detail`. */
const DETAILED: Partial<Record<RpcErrorCode, (detail: unknown) => string | null>> = {
  SCALE_TOTALS_MISMATCH: (detail) => {
    const s = ScaleMismatchSchema.safeParse(detail).data;
    return s ? `No coincide con el papel de la balanza ${s.scale_no}: ${MISMATCH_WORDS[s.what]}. No se ha guardado nada.` : null;
  },
  TRANSFER_EXCEEDS_STOCK: (detail) => {
    const u = UnitTransferShortfallSchema.safeParse(detail).data;
    if (u) return `${u.shop} solo tiene ${formatCount(u.available_units, UNIT_WORDS)} de ${u.product} y se piden ${formatInt(u.requested_units)}.`;
    const s = TransferShortfallSchema.safeParse(detail).data;
    if (!s) return null;
    return `${s.shop} solo tiene ${formatStockKg(s.available_grams)} de ${s.product} (${inCrates(s.available_grams, s.crate_grams)}) y se piden ${formatStockKg(s.requested_grams)} (${inCrates(s.requested_grams, s.crate_grams)}).`;
  },
  CRATE_WEIGHT_INVALID: (detail) => {
    const s = CrateDetailSchema.safeParse(detail).data;
    if (!s) return null;
    return `El peso por caja de ${s.product} no puede ser ${formatKg(s.crate_grams)}: una caja pesa ${CRATE_WEIGHT_RANGE}.`;
  },
};

function parseDetail(text: string | null | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function isRpcErrorCode(value: string): value is RpcErrorCode {
  return (RPC_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * AppError for a code the migrations raise, with the status and message of RPC_ERRORS; a code
 * with figures (DETAILED) says them when the database sent them, as `details`. One marked
 * detailForClient hands its detail on as it is.
 */
export function rpcAppError(code: RpcErrorCode, detailText?: string | null): AppError {
  const entry: RpcErrorEntry = RPC_ERRORS[code];
  if (entry.detailForClient) return new AppError(entry.status, code, entry.message, parseDetail(detailText));
  const detail = DETAILED[code] ? parseDetail(detailText) : undefined;
  const message = detail === undefined ? null : DETAILED[code]?.(detail);
  return message ? new AppError(entry.status, code, message, detail) : new AppError(entry.status, code, entry.message);
}

/** Errors Postgres / PostgREST raise themselves (not our functions), by SQLSTATE / PGRST code. */
const SQLSTATE_ERRORS: Readonly<Record<string, { status: number; code: string; message: string }>> = {
  "23514": { status: 422, code: "CHECK_VIOLATION", message: "Los datos no cumplen las reglas (por ejemplo, más cajas de las compradas)." },
  "23503": { status: 404, code: "NOT_FOUND", message: "La tienda, el producto o la línea ya no existe. Actualiza la pantalla." },
  "23505": { status: 409, code: "DUPLICATE", message: "Ese registro ya existe." },
  "22P02": { status: 422, code: "INVALID_PAYLOAD", message: RPC_ERRORS.INVALID_PAYLOAD.message },
  "22003": { status: 422, code: "OUT_OF_RANGE", message: "Algún número está fuera de rango." },
  // The public demo keeps a visitor's changes in the browser (src/lib/public-demo/visitor.ts).
  DEMO_FULL: { status: 422, code: "DEMO_FULL", message: "Demo: ya no caben más cambios en tu navegador. Pulsa «Empezar de nuevo» en la pantalla de inicio." },
  PGRST202: { status: 503, code: "NOT_DEPLOYED", message: "La base de datos no tiene esta función. Aplica las migraciones." },
};

interface PostgrestErrorLike {
  code?: string;
  message?: string;
  /** The DETAIL of the raise. */
  details?: string | null;
}

function toThrowable(fn: string, error: PostgrestErrorLike): AppError | DbError {
  if (error.code === "P0001" && error.message !== undefined && isRpcErrorCode(error.message)) return rpcAppError(error.message, error.details);
  const known = error.code === undefined ? undefined : SQLSTATE_ERRORS[error.code];
  if (known) return new AppError(known.status, known.code, known.message);
  return new DbError(`rpc:${fn}`, error);
}

type Functions = Database["public"]["Functions"];
export type RpcName = keyof Functions;

/**
 * Calls `fn` and returns its Zod-parsed result. Throws AppError for the codes above and
 * DbError for anything else (connection, timeout, unknown code, unexpected shape).
 * Use `z.unknown()` as schema for functions that return void.
 */
export async function callRpc<F extends RpcName, S extends z.ZodType>(db: ServiceClient, fn: F, args: Functions[F]["Args"], schema: S): Promise<z.output<S>> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw toThrowable(fn, error);
  return readRows(`rpc:${fn}`, schema, { data, error: null });
}

/**
 * callRpc() for a function that returns rows. PostgREST cuts any answer at max_rows (1000,
 * supabase/config.toml) without an error, so when the exact count says rows are missing the
 * rest is read page by page. The function must order its rows totally, so that pages follow
 * one order; `keyOf` drops a row read twice when rows were added between two pages. Under
 * the cap this is one request, exactly as callRpc().
 */
export async function callRpcAllRows<F extends RpcName, Row>(
  db: ServiceClient,
  fn: F,
  args: Functions[F]["Args"],
  schema: z.ZodType<Row[]>,
  keyOf: (row: Row) => string,
): Promise<Row[]> {
  const first = await db.rpc(fn, args, { count: "exact" });
  if (first.error) throw toThrowable(fn, first.error);
  const rows = readRows(`rpc:${fn}`, schema, { data: first.data, error: null });
  const cap = rows.length;
  if (typeof first.count !== "number" || cap === 0 || cap >= first.count) return rows;

  const byKey = new Map(rows.map((r) => [keyOf(r), r]));
  for (let from = cap; ; from += cap) {
    const next = await db.rpc(fn, args).range(from, from + cap - 1);
    if (next.error) throw toThrowable(fn, next.error);
    const page = readRows(`rpc:${fn}`, schema, { data: next.data, error: null });
    for (const r of page) byKey.set(keyOf(r), r);
    if (page.length < cap) return [...byKey.values()];
  }
}
