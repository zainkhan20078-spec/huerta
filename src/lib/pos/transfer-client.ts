import { requestJson, type ApiResult, type FetchLike } from "@/lib/client/request";
import {
  MAX_CRATES_PER_TRANSFER,
  TransferRequestInputSchema,
  TransferRequestResponseSchema,
  type TransferRequestInput,
  type TransferRequestResponse,
} from "@/lib/contracts";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import { DEMO_NOTIFICATION_CODE } from "@/lib/public-demo/config";

/** Client side of POST /api/pos/transfers ("Pedir Traspaso"). Never throws. */

export const TRANSFERS_ENDPOINT = "/api/pos/transfers";
/**
 * The modal cannot be closed while the request runs (and it covers the till),
 * so the request must end. Generous enough for the server-side owner alert.
 */
export const TRANSFER_TIMEOUT_MS = 15_000;

export async function submitTransferRequest(input: TransferRequestInput, fetchImpl?: FetchLike): Promise<ApiResult<TransferRequestResponse>> {
  const parsed = TransferRequestInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, status: null, code: "VALIDATION_ERROR", message: `Traspaso no válido: pide de 1 a ${MAX_CRATES_PER_TRANSFER} cajas de otra tienda.` };
  }
  return requestJson(TRANSFERS_ENDPOINT, {
    method: "POST",
    json: parsed.data,
    schema: TransferRequestResponseSchema,
    timeoutMs: TRANSFER_TIMEOUT_MS,
    // An identical request repeated within 2 minutes is deduplicated by the server.
    messages: { TIMEOUT: "La red no responde. Inténtalo de nuevo: si ya se envió, no se duplicará." },
    fetchImpl,
  });
}

/** Did the owner get the Telegram/WhatsApp alert? */
export function describeNotification(n: TransferRequestResponse["notification"]): string {
  if (n.error === DEMO_NOTIFICATION_CODE) return "En la demo no se envía ningún aviso: apruébalo tú en el Resumen del encargado.";
  if (n.delivered) return n.channel === "whatsapp" ? "Aviso enviado al encargado por WhatsApp." : "Aviso enviado al encargado por Telegram.";
  if (n.error === "FEATURE_OFF") return "Los avisos automáticos están apagados: díselo al encargado para que lo apruebe.";
  return "No se pudo avisar al encargado automáticamente: llámale para que lo apruebe.";
}

/** The till's confirmation once the request is stored, e.g. "Traspaso pedido: 3 cajas de Tomate desde Shop 2. Aviso enviado…". */
export function transferRequestedMessage(result: TransferRequestResponse, productName: string, fromShopName: string): string {
  const crates = formatCount(result.transfer.crates_requested, CRATE_WORDS);
  const repeated = result.duplicate ? " Ya lo habías pedido hace un momento." : "";
  return `Traspaso pedido: ${crates} de ${productName} desde ${fromShopName}.${repeated} ${describeNotification(result.notification)}`;
}
