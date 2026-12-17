import { UPLOAD_LIMITS } from "../contracts";
import { sniffFileType, type SniffedMime, type SniffedType } from "./sniff";

/** Validation of multipart uploads (size, emptiness, magic-byte type) before any processing. */

export type IncomingFileErrorCode = "FILE_TOO_LARGE" | "EMPTY_FILE" | "UNSUPPORTED_FILE_TYPE";

export const INCOMING_FILE_MESSAGES_ES: Record<IncomingFileErrorCode, string> = {
  FILE_TOO_LARGE: "El archivo supera 4 MB. Haz la foto con menos resolución o comprime el PDF.",
  EMPTY_FILE: "El archivo está vacío.",
  UNSUPPORTED_FILE_TYPE: "Formato no compatible. Usa fotos JPG, PNG, WEBP o HEIC, o un PDF.",
};

export interface IncomingFile extends SniffedType {
  /** Sanitised display name (for per-file error reporting only). */
  name: string;
  bytes: Buffer;
  size: number;
}

export type IncomingFileResult = { ok: true; file: IncomingFile } | { ok: false; name: string; code: IncomingFileErrorCode; message: string };

/** FormData entries are `File | string`; anything non-string is a File. */
export function isFileEntry(entry: FormDataEntryValue | null): entry is File {
  return entry !== null && typeof entry !== "string";
}

/** Base name without path segments or control characters, max 120 chars. */
export function displayFileName(raw: string, fallback: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 120);
  return cleaned || fallback;
}

export async function readIncomingFile(file: File, allowed: readonly SniffedMime[], fallbackName: string, maxBytes: number = UPLOAD_LIMITS.bytesPerFile): Promise<IncomingFileResult> {
  const name = displayFileName(file.name, fallbackName);
  const fail = (code: IncomingFileErrorCode): IncomingFileResult => ({ ok: false, name, code, message: INCOMING_FILE_MESSAGES_ES[code] });

  // Check the declared size first so oversized uploads are never buffered twice.
  if (file.size > maxBytes) return fail("FILE_TOO_LARGE");
  if (file.size === 0) return fail("EMPTY_FILE");
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > maxBytes) return fail("FILE_TOO_LARGE");
  if (bytes.length === 0) return fail("EMPTY_FILE");

  const sniffed = sniffFileType(bytes);
  if (!sniffed || !allowed.includes(sniffed.mime)) return fail("UNSUPPORTED_FILE_TYPE");
  return { ok: true, file: { name, bytes, size: bytes.length, mime: sniffed.mime, ext: sniffed.ext } };
}

/** Parses a multipart body; null when the body is not valid multipart/form-data (or was truncated). */
export async function readMultipart(request: Request): Promise<FormData | null> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) return null;
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

/** Declared Content-Length in bytes (null when absent or invalid). */
export function declaredContentLength(request: Request): number | null {
  const raw = request.headers.get("content-length");
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
