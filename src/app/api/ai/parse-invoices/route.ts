import { parseInvoiceFiles } from "@/lib/ai/parse-invoices";
import { requireOwner } from "@/lib/auth/session";
import { UPLOAD_LIMITS } from "@/lib/contracts";
import { AppError } from "@/lib/errors";
import { FEATURES } from "@/lib/features/registry";
import { featureOn, requireFeature } from "@/lib/features/server";
import { jsonOk, route } from "@/lib/http";
import { fewUploads } from "@/lib/public-demo/uploads";
import { declaredContentLength, isFileEntry, readMultipart } from "@/lib/storage/incoming";

export const maxDuration = 60;

/** Time budget for all Gemini work, leaving headroom for uploads, the RPC and the response. */
const AI_BUDGET_MS = 50_000;
/** One request carries at most UPLOAD_LIMITS.bytesPerRequest of files, plus multipart overhead. */
const MAX_BODY_BYTES = UPLOAD_LIMITS.bytesPerRequest + 256 * 1024;

/** multipart field "files": 1..UPLOAD_LIMITS.filesPerRequest files (each checked by the service). */
async function readInvoiceFiles(request: Request): Promise<File[]> {
  const length = declaredContentLength(request);
  if (length !== null && length > MAX_BODY_BYTES) {
    throw new AppError(413, "PAYLOAD_TOO_LARGE", "Demasiados datos en un envío (máximo 4 MB). Envía los PDF en otro envío.");
  }
  const form = await readMultipart(request);
  if (!form) throw new AppError(400, "INVALID_MULTIPART", "No se pudo leer el envío. Vuelve a seleccionar las fotos.");

  const entries = form.getAll("files");
  const files = entries.filter(isFileEntry);
  if (files.length !== entries.length) throw new AppError(400, "VALIDATION_ERROR", "El campo «files» solo admite archivos.");
  if (files.length === 0) throw new AppError(400, "VALIDATION_ERROR", "Añade al menos una foto o PDF de la factura.");
  if (files.length > UPLOAD_LIMITS.filesPerRequest) {
    throw new AppError(400, "VALIDATION_ERROR", `Máximo ${UPLOAD_LIMITS.filesPerRequest} archivos por envío.`);
  }
  return files;
}

/**
 * POST /api/ai/parse-invoices — owner only. 200 ParseInvoicesResponse (per-file errors[]
 * included); 422 NO_READABLE_INVOICES; 413 PAYLOAD_TOO_LARGE; AI failures (src/lib/ai/errors.ts).
 */
export const POST = route("ai/parse-invoices", fewUploads(async (request) => {
  const startedAt = Date.now();
  await requireOwner();
  await requireFeature("invoice_scan");
  const files = await readInvoiceFiles(request);
  const packaged = FEATURES.packaged_goods.pending ? "none" : (await featureOn("packaged_goods")) ? "on" : "off";
  const body = await parseInvoiceFiles(files, { deadlineAt: startedAt + AI_BUDGET_MS, packaged });
  return jsonOk(body);
}));
