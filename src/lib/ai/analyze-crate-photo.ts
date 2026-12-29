import "server-only";
import { randomUUID } from "node:crypto";
import { AnalyzeCratePhotoResponseSchema, type AnalyzeCratePhotoResponse } from "../contracts";
import { AppError } from "../errors";
import { log, zodSummary } from "../log";
import { roundHalfUp } from "../money";
import { cropProductImage, imageLibrary, isUsableBox, MIN_ANALYSIS_SIDE, normalizeImageForAnalysis, type Box2d } from "../storage/crop";
import { readIncomingFile, type IncomingFile } from "../storage/incoming";
import { IMAGE_MIMES } from "../storage/sniff";
import { datedObjectPath, storageRef, uploadObject } from "../storage/upload";
import { getServiceClient, STORAGE_BUCKETS, type ServiceClient } from "../supabase/server";
import {
  buildCrateUserPrompt,
  CRATE_ANALYSIS_JSON_SCHEMA,
  CRATE_SYSTEM_INSTRUCTION,
  CRATE_UNUSABLE_MESSAGES_ES,
  CrateAnalysisSchema,
  type CrateAnalysis,
} from "./crate-analysis";
import { aiAppError, isAiError, type AiError } from "./errors";
import { assertAiConfigured, generateStructured } from "./gemini";
import { isPublicDemo } from "../public-demo/config";
import { preferredLine, rankCandidates, resolveMatch } from "./matching";
import { loadDraftCandidates, type DraftCandidate } from "./repository";
import { cleanOptional } from "./text";

/**
 * POST /api/ai/analyze-crate-photo orchestration (spec §S2.2):
 * validate photo -> load open invoice lines server-side -> normalise image -> Gemini
 * (count, brand, produce, match, produce box) -> deterministic cross-check ->
 * upload raw photo (private) + cropped 4:3 product image (public, only when produce
 * is visible).
 *
 * Nothing is written to invoice_lines here: the match is only a proposal. The crop
 * URL is returned and becomes the line's proposed POS image only when the owner
 * confirms the line (admin confirmUnloading), so a wrong guess never reaches a POS.
 *
 * Returns the response body or throws AppError (the route answers it as-is).
 */

const CRATE_TIMEOUT_MS = 40_000;
const CRATE_THINKING_BUDGET = 1_024;
const CRATE_MAX_OUTPUT_TOKENS = 4_096;
export const MAX_RESPONSE_CANDIDATES = 50;
/** Shared with the route, which rejects an oversized body before reading it. */
export const PHOTO_TOO_LARGE_MESSAGE = "La foto supera 4 MB. Hazla con menos resolución.";

type UnreadableReason = keyof typeof CRATE_UNUSABLE_MESSAGES_ES;

/** 422 UNREADABLE_PHOTO with an actionable Spanish message; details.reason for the UI. */
function unreadable(reason: UnreadableReason): AppError {
  return new AppError(422, "UNREADABLE_PHOTO", CRATE_UNUSABLE_MESSAGES_ES[reason], { reason });
}

/** AI failures as the route answers them; a refused or undecodable photo is "take another photo". */
function crateAiError(err: AiError): AppError {
  if (err.code === "AI_BLOCKED") return new AppError(422, "UNREADABLE_PHOTO", "No se ha podido leer esta foto. Haz otra solo de las cajas.");
  if (err.code === "AI_INVALID_INPUT") return unreadable("undecodable");
  return aiAppError(err.code);
}

function toBox(values: readonly number[] | null): Box2d | null {
  if (!values || values.length !== 4) return null;
  const box: Box2d = [values[0], values[1], values[2], values[3]];
  return isUsableBox(box) ? box : null;
}

type PreparedImage = { ok: true; analysis: { data: Buffer; mime: string }; cropSource: Buffer } | { ok: false; reason: "undecodable" | "too_small" };

/** 503 when this server cannot open any photo: taking another one would not help. */
async function requireImageLibrary(): Promise<void> {
  try {
    await imageLibrary();
  } catch (err) {
    throw new AppError(503, "PHOTOS_UNAVAILABLE", "El servidor no puede leer fotos ahora mismo. No se ha guardado nada: cuenta las cajas y apúntalas a mano.", undefined, { cause: err });
  }
}

async function prepareImage(photo: IncomingFile): Promise<PreparedImage> {
  await requireImageLibrary();
  try {
    const normalized = await normalizeImageForAnalysis(photo.bytes);
    if (Math.min(normalized.width, normalized.height) < MIN_ANALYSIS_SIDE) return { ok: false, reason: "too_small" };
    return { ok: true, analysis: { data: normalized.data, mime: normalized.mime }, cropSource: normalized.data };
  } catch {
    // The bundled libvips cannot decode HEVC (HEIC). Gemini reads HEIC natively, so analyse the
    // original and let the crop step fail softly (product_image_url = null).
    if (photo.mime === "image/heic" || photo.mime === "image/heif") {
      return { ok: true, analysis: { data: photo.bytes, mime: photo.mime }, cropSource: photo.bytes };
    }
    return { ok: false, reason: "undecodable" };
  }
}

async function uploadRawPhoto(client: ServiceClient, photo: IncomingFile, now: Date): Promise<string | null> {
  try {
    const { path } = await uploadObject(STORAGE_BUCKETS.unloadingPhotos, datedObjectPath(photo.ext, now), photo.bytes, photo.mime, { client });
    return storageRef(STORAGE_BUCKETS.unloadingPhotos, path);
  } catch (err) {
    log.warn("ai.crate_photo.raw_upload_failed", {}, err);
    return null;
  }
}

async function cropAndUpload(client: ServiceClient, source: Buffer, box: Box2d, productId: string | null): Promise<string | null> {
  try {
    const webp = await cropProductImage(source, box);
    // Unmatched photos still get a crop so the owner's manual pick can use it.
    const folder = productId ?? "unassigned";
    const { publicUrl } = await uploadObject(STORAGE_BUCKETS.productImages, `products/${folder}/${randomUUID()}.webp`, webp, "image/webp", { client });
    return publicUrl;
  } catch (err) {
    log.warn("ai.crate_photo.crop_upload_failed", {}, err);
    return null;
  }
}

async function analyse(image: { data: Buffer; mime: string }, candidates: readonly DraftCandidate[], deadlineAt: number): Promise<CrateAnalysis> {
  const promptCandidates = candidates.map((c) => ({
    id: c.invoice_line_id,
    product: c.product_name,
    brand: c.brand_name,
    category: c.category_bracket,
    remaining_crates: c.remaining_unallocated_crates,
  }));
  return generateStructured({
    label: "crate-photo",
    parts: [{ inlineData: { mimeType: image.mime, data: image.data.toString("base64") } }, { text: buildCrateUserPrompt(promptCandidates) }],
    jsonSchema: CRATE_ANALYSIS_JSON_SCHEMA,
    zodSchema: CrateAnalysisSchema,
    systemInstruction: CRATE_SYSTEM_INSTRUCTION,
    timeoutMs: CRATE_TIMEOUT_MS,
    deadlineAt,
    thinkingBudget: CRATE_THINKING_BUDGET,
    maxOutputTokens: CRATE_MAX_OUTPUT_TOKENS,
  });
}

export async function analyzeCratePhoto(
  photo: File,
  invoiceLineIds: readonly string[] | null,
  options: { deadlineAt: number; now?: Date },
): Promise<AnalyzeCratePhotoResponse> {
  const now = options.now ?? new Date();
  try {
    assertAiConfigured();
  } catch (err) {
    throw isAiError(err) ? crateAiError(err) : err;
  }

  const incoming = await readIncomingFile(photo, IMAGE_MIMES, "foto");
  if (!incoming.ok) {
    if (incoming.code === "FILE_TOO_LARGE") throw new AppError(413, "FILE_TOO_LARGE", PHOTO_TOO_LARGE_MESSAGE);
    throw unreadable(incoming.code === "EMPTY_FILE" ? "undecodable" : "unsupported_format");
  }

  const client = getServiceClient();
  const candidates = await loadDraftCandidates(client, invoiceLineIds, now);
  if (candidates.length === 0) {
    throw new AppError(409, "NO_DRAFT_LINES", "No hay líneas de factura pendientes de descargar. Escanea primero las facturas.");
  }

  // Public demo: a stranger's image is neither decoded nor stored; the answer is canned anyway.
  const demo = isPublicDemo();
  const image: PreparedImage = demo
    ? { ok: true, analysis: { data: incoming.file.bytes, mime: incoming.file.mime }, cropSource: incoming.file.bytes }
    : await prepareImage(incoming.file);
  if (!image.ok) throw unreadable(image.reason);

  let analysis: CrateAnalysis;
  try {
    analysis = await analyse(image.analysis, candidates, options.deadlineAt);
  } catch (err) {
    throw isAiError(err) ? crateAiError(err) : err;
  }
  if (!analysis.photo_usable) throw unreadable(analysis.unusable_reason);
  if (analysis.detected_crate_count === 0) throw unreadable("no_crates_visible");

  const brand = cleanOptional(analysis.detected_crate_brand, 120);
  const produce = cleanOptional(analysis.detected_produce, 120);
  const ranked = rankCandidates(candidates, { produce, brand, crateCount: analysis.detected_crate_count });
  const decision = resolveMatch({ ranked, geminiLineId: analysis.matched_invoice_line_id, geminiConfidence: analysis.confidence_score });
  const matchedId = decision.matchedId ? preferredLine(ranked, decision.matchedId) : null;
  const matched = matchedId ? (candidates.find((c) => c.invoice_line_id === matchedId) ?? null) : null;

  // No produce visible (closed boxes, the van): no crop. A centred crop of cardboard
  // would otherwise replace a good POS photo on publish.
  const produceBox = produce !== null ? toBox(analysis.produce_box_2d) : null;
  const [photoRef, productImageUrl] = await Promise.all([
    demo ? Promise.resolve(null) : uploadRawPhoto(client, incoming.file, now),
    produceBox && !demo ? cropAndUpload(client, image.cropSource, produceBox, matched?.product_id ?? null) : Promise.resolve(null),
  ]);

  const body: AnalyzeCratePhotoResponse = {
    matched_invoice_line_id: matched?.invoice_line_id ?? null,
    confidence_score: matched ? decision.confidence : 0,
    detected_crate_count: analysis.detected_crate_count,
    detected_crate_brand: brand,
    detected_produce: produce,
    remaining_unallocated_crates: matched ? matched.crates_bought - matched.crates_unloaded : null,
    needs_shop_selection: true,
    photo_url: photoRef,
    product_image_url: productImageUrl,
    candidates: ranked.slice(0, MAX_RESPONSE_CANDIDATES).map((c) => ({
      invoice_line_id: c.invoice_line_id,
      product_name: c.product_name,
      brand_name: c.brand_name,
      remaining_unallocated_crates: c.remaining_unallocated_crates,
      score: roundHalfUp(c.score, 2),
    })),
  };
  const checked = AnalyzeCratePhotoResponseSchema.safeParse(body);
  if (!checked.success) throw new Error(`analyze-crate-photo response failed contract validation (${zodSummary(checked.error)})`);
  return checked.data;
}
