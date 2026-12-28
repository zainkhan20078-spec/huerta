import { z } from "zod";
import { analyzeCratePhoto, PHOTO_TOO_LARGE_MESSAGE } from "@/lib/ai/analyze-crate-photo";
import { requireOwner } from "@/lib/auth/session";
import { UPLOAD_LIMITS, UuidSchema } from "@/lib/contracts";
import { AppError, parseInput } from "@/lib/errors";
import { requireFeature } from "@/lib/features/server";
import { jsonOk, route } from "@/lib/http";
import { limitDemoWrite } from "@/lib/public-demo/limits";
import { declaredContentLength, isFileEntry, readMultipart } from "@/lib/storage/incoming";

export const maxDuration = 60;

const AI_BUDGET_MS = 50_000;
const MAX_BODY_BYTES = UPLOAD_LIMITS.bytesPerFile + 256 * 1024;
const LINE_IDS_MESSAGE = "«invoice_line_ids» debe ser un array JSON de ids.";

/** No size cap here: the body cap bounds it, and loadDraftCandidates ignores a list too long to restrict anything. */
const InvoiceLineIdsSchema = z.array(UuidSchema);

/**
 * Optional "invoice_line_ids": JSON array of uuids (draft lines, or published lines that still
 * have crates on the van). Absent / "" / [] -> null: every draft plus the recently published
 * lines with crates left (see loadDraftCandidates).
 */
function parseLineIds(raw: FormDataEntryValue | null): string[] | null {
  if (raw === null || (typeof raw === "string" && raw.trim() === "")) return null;
  if (typeof raw !== "string") throw new AppError(400, "VALIDATION_ERROR", LINE_IDS_MESSAGE);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", LINE_IDS_MESSAGE);
  }
  const ids = [...new Set(parseInput(InvoiceLineIdsSchema, json, "«invoice_line_ids» no es válido.").map((id) => id.toLowerCase()))];
  return ids.length > 0 ? ids : null;
}

/** multipart "photo" (one image) and optional "invoice_line_ids". */
async function readCratePhotoForm(request: Request): Promise<{ photo: File; lineIds: string[] | null }> {
  const length = declaredContentLength(request);
  if (length !== null && length > MAX_BODY_BYTES) throw new AppError(413, "FILE_TOO_LARGE", PHOTO_TOO_LARGE_MESSAGE);
  const form = await readMultipart(request);
  if (!form) throw new AppError(400, "INVALID_MULTIPART", "No se pudo leer el envío. Vuelve a hacer la foto.");
  const photo = form.get("photo");
  if (!isFileEntry(photo)) throw new AppError(400, "VALIDATION_ERROR", "Falta la foto de las cajas (campo «photo»).");
  return { photo, lineIds: parseLineIds(form.get("invoice_line_ids")) };
}

/**
 * POST /api/ai/analyze-crate-photo — owner only. 200 AnalyzeCratePhotoResponse;
 * 422 UNREADABLE_PHOTO; 409 NO_DRAFT_LINES; 413 FILE_TOO_LARGE; AI failures (src/lib/ai/errors.ts).
 */
export const POST = route("ai/analyze-crate-photo", async (request) => {
  const startedAt = Date.now();
  await requireOwner();
  await requireFeature("crate_scan");
  await limitDemoWrite();
  const { photo, lineIds } = await readCratePhotoForm(request);
  const body = await analyzeCratePhoto(photo, lineIds, { deadlineAt: startedAt + AI_BUDGET_MS });
  return jsonOk(body);
});
