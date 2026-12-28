import { requestJson, type ApiResult, type FetchLike } from "@/lib/client/request";
import type { Product } from "@/lib/contracts";
import { formatKg } from "@/lib/money";
import { SpoilageRequestSchema, SpoilageResponseSchema, type LedgerEvent, type SpoilageRequest, type SpoilageResponse } from "./schemas";

/**
 * Client side of POST /api/pos/spoilage (merma). Online only: unlike sales,
 * a merma is not queued offline. Never throws. The caller generates event_id once
 * per confirmation and reuses it on every retry, so a retry after an ambiguous
 * failure is never counted twice.
 */

export const SPOILAGE_ENDPOINT = "/api/pos/spoilage";
/** The confirm dialog cannot be closed while the request runs, so it must end. */
export const SPOILAGE_TIMEOUT_MS = 10_000;
export const SPOILAGE_OFFLINE_MESSAGE = "Sin conexión: la merma solo se puede registrar con internet. Inténtalo cuando vuelva la red.";

/** A merma waiting for confirmation. */
export interface SpoilageTarget {
  /** Generated once when the dialog opens; every retry reuses it (idempotent on the server). */
  eventId: string;
  product: Product;
  /** Captured at the tap; later scale changes do not affect it. */
  grams: number;
  /** Typed in kilos because no live scale was there: stored with the merma as its note. */
  typed?: boolean;
}

export const TYPED_WEIGHT_NOTE = "Peso escrito a mano";

export async function submitSpoilage(input: SpoilageRequest, opts: { online?: boolean; fetchImpl?: FetchLike } = {}): Promise<ApiResult<SpoilageResponse>> {
  const parsed = SpoilageRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, status: null, code: "VALIDATION_ERROR", message: "Merma no válida: el peso debe estar entre 1 g y 100 kg." };
  if (opts.online === false) return { ok: false, status: null, code: "OFFLINE", message: SPOILAGE_OFFLINE_MESSAGE };
  return requestJson(SPOILAGE_ENDPOINT, {
    method: "POST",
    json: parsed.data,
    schema: SpoilageResponseSchema,
    timeoutMs: SPOILAGE_TIMEOUT_MS,
    messages: { TIMEOUT: "La red no responde. Vuelve a tocar «Registrar merma»: no se descontará dos veces.", NETWORK: SPOILAGE_OFFLINE_MESSAGE },
    fetchImpl: opts.fetchImpl,
  });
}

/** "1,250 kg de Lechuga (Shop 1)" */
export function spoilageSummary(grams: number, productName: string, shopName: string): string {
  return `${formatKg(grams)} de ${productName} (${shopName})`;
}

/** The till's confirmation once the merma is stored. */
export function spoilageRecordedMessage(target: SpoilageTarget, result: SpoilageResponse): string {
  return `Merma registrada: ${formatKg(target.grams)} de ${target.product.name}${result.duplicate ? " (ya estaba registrada)" : ""}.`;
}

/**
 * The ledger row record_spoilage wrote, to apply to the local stock at once.
 * Keyed by ledger_id, so the Realtime INSERT (or a replayed duplicate) is not counted twice.
 */
export function spoilageLedgerEvent(input: Pick<SpoilageRequest, "shop_id" | "product_id" | "grams">, result: SpoilageResponse): LedgerEvent {
  return { id: result.ledger_id, shop_id: input.shop_id, product_id: input.product_id, grams_delta: -input.grams };
}
