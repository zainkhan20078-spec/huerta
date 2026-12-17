import { UPLOAD_LIMITS } from "@/lib/contracts";

/**
 * Browser-side upload preparation for the AI endpoints (ARCHITECTURE.md §4):
 * images are decoded with EXIF orientation applied, scaled so the longest side is
 * <= 1600 px and re-encoded as JPEG q0.82; PDFs pass through untouched. Every file must
 * fit UPLOAD_LIMITS.bytesPerFile; ai-api.ts then groups the files into requests.
 *
 * Browser only (createImageBitmap / canvas). The pure helpers are unit-tested.
 */

export const MAX_IMAGE_SIDE_PX = 1600;
export const JPEG_QUALITY = 0.82;

export type CompressionErrorCode = "NO_FILES" | "TOO_MANY_FILES" | "UNSUPPORTED_TYPE" | "FILE_TOO_LARGE" | "DECODE_FAILED";

/** Typed failure with a Spanish, user-facing message. */
export class ImageCompressionError extends Error {
  constructor(
    readonly code: CompressionErrorCode,
    message: string,
    readonly fileName: string | null = null,
  ) {
    super(message);
    this.name = "ImageCompressionError";
  }
}

export type UploadKind = "image" | "pdf" | "unsupported";

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i;

/** Some phones report HEIC files with an empty MIME type, so the extension is a fallback. */
export function classifyUpload(file: { name: string; type: string }): UploadKind {
  const type = file.type.toLowerCase();
  if (type === "application/pdf" || (type === "" && /\.pdf$/i.test(file.name))) return "pdf";
  if (type.startsWith("image/") || (type === "" && IMAGE_EXTENSIONS.test(file.name))) return "image";
  return "unsupported";
}

/** Scales (width, height) so the longest side is <= maxSide; never upscales. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (!(longest > 0)) return { width: 1, height: 1 };
  const scale = Math.min(1, maxSide / longest);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** "IMG_0001.HEIC" -> "IMG_0001.jpg" */
export function toJpegName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, "").trim();
  return `${base || "foto"}.jpg`;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB`;
}

/** "4 MB": the per-file limit as the messages show it. */
const MAX_FILE_TEXT = formatMb(UPLOAD_LIMITS.bytesPerFile);

async function encodeJpeg(bitmap: ImageBitmap, width: number, height: number): Promise<Blob> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      // JPEG has no alpha: paint white first so transparent PNGs do not turn black.
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      return canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY });
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas context unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("canvas.toBlob returned null"))), "image/jpeg", JPEG_QUALITY);
  });
}

/**
 * One image -> JPEG File (<= 1600 px). When the browser cannot decode the format
 * (e.g. HEIC outside Safari) the original is sent if it fits the server limit.
 */
async function decodeImage(file: File): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
}

export async function compressImage(file: File): Promise<File> {
  const bitmap = await decodeImage(file);
  if (!bitmap) {
    if (file.size <= UPLOAD_LIMITS.bytesPerFile) return file;
    throw new ImageCompressionError(
      "DECODE_FAILED",
      `No se puede procesar «${file.name}» en este navegador (por ejemplo, fotos HEIC) y pesa ${formatMb(file.size)} (máximo ${MAX_FILE_TEXT}). Haz la foto con la cámara en formato JPEG («Más compatible») o elige una más pequeña.`,
      file.name,
    );
  }

  try {
    const target = fitWithin(bitmap.width, bitmap.height, MAX_IMAGE_SIDE_PX);
    const blob = await encodeJpeg(bitmap, target.width, target.height);
    const alreadySmallJpeg = file.type === "image/jpeg" && target.width === bitmap.width && target.height === bitmap.height && file.size <= blob.size;
    if (alreadySmallJpeg) return file;
    if (blob.size > UPLOAD_LIMITS.bytesPerFile) {
      throw new ImageCompressionError("FILE_TOO_LARGE", `La foto «${file.name}» sigue pesando más de ${MAX_FILE_TEXT} tras comprimirla.`, file.name);
    }
    return new File([blob], toJpegName(file.name), { type: "image/jpeg", lastModified: file.lastModified });
  } catch (err) {
    if (err instanceof ImageCompressionError) throw err;
    if (file.size <= UPLOAD_LIMITS.bytesPerFile) return file;
    throw new ImageCompressionError("DECODE_FAILED", `No se ha podido comprimir «${file.name}». Inténtalo con otra foto.`, file.name);
  } finally {
    bitmap.close();
  }
}

export interface PrepareUploadsOptions {
  /** "images": photos only (crate scan). "images-and-pdf": facturas (images or PDF). */
  accept: "images" | "images-and-pdf";
  maxFiles?: number;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Validates and compresses a selection. Sequential on purpose: decoding several
 * 12 MP photos in parallel can exhaust memory on phones.
 */
export async function prepareUploads(selection: ArrayLike<File> | Iterable<File>, options: PrepareUploadsOptions): Promise<File[]> {
  const files = Array.from(selection);
  const maxFiles = options.maxFiles ?? UPLOAD_LIMITS.filesPerRequest;
  if (files.length === 0) throw new ImageCompressionError("NO_FILES", "No se ha seleccionado ninguna foto.");
  if (files.length > maxFiles) {
    throw new ImageCompressionError("TOO_MANY_FILES", maxFiles === 1 ? "Elige una sola foto." : `Máximo ${maxFiles} archivos por envío. Has elegido ${files.length}.`);
  }

  const out: File[] = [];
  for (const [i, file] of files.entries()) {
    const kind = classifyUpload(file);
    if (kind === "unsupported" || (kind === "pdf" && options.accept === "images")) {
      throw new ImageCompressionError(
        "UNSUPPORTED_TYPE",
        options.accept === "images" ? `«${file.name}» no es una foto.` : `«${file.name}» no es una foto ni un PDF.`,
        file.name,
      );
    }
    if (kind === "pdf") {
      if (file.size > UPLOAD_LIMITS.bytesPerFile) {
        throw new ImageCompressionError("FILE_TOO_LARGE", `El PDF «${file.name}» pesa ${formatMb(file.size)} (máximo ${MAX_FILE_TEXT}).`, file.name);
      }
      out.push(file);
    } else {
      out.push(await compressImage(file));
    }
    options.onProgress?.(i + 1, files.length);
  }
  return out;
}
