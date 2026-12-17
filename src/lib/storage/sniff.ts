/**
 * File type detection by MAGIC BYTES. The browser-declared MIME type and the file
 * extension are never trusted: the sniffed type decides what we accept, what we send
 * to Gemini and the Content-Type we store.
 */

export const SNIFFED_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
} as const;

export type SniffedMime = keyof typeof SNIFFED_TYPES;

export interface SniffedType {
  mime: SniffedMime;
  ext: (typeof SNIFFED_TYPES)[SniffedMime];
}

export const IMAGE_MIMES: readonly SniffedMime[] = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const INVOICE_MIMES: readonly SniffedMime[] = [...IMAGE_MIMES, "application/pdf"];

const HEIC_BRANDS: ReadonlySet<string> = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"]);
const GENERIC_HEIF_BRANDS: ReadonlySet<string> = new Set(["mif1", "msf1", "heif"]);
const AVIF_BRANDS: ReadonlySet<string> = new Set(["avif", "avis"]);

function ascii(bytes: Uint8Array, start: number, length: number): string {
  if (bytes.length < start + length) return "";
  let s = "";
  for (let i = start; i < start + length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((b, i) => bytes[offset + i] === b);
}

function typeOf(mime: SniffedMime): SniffedType {
  return { mime, ext: SNIFFED_TYPES[mime] };
}

/** ISO-BMFF `ftyp` box: HEIC/HEIF (AVIF and video containers are rejected). */
function sniffHeif(bytes: Uint8Array): SniffedType | null {
  if (ascii(bytes, 4, 4) !== "ftyp") return null;
  const boxSize = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  const major = ascii(bytes, 8, 4);
  const compatible: string[] = [];
  const end = Math.min(boxSize, bytes.length, 256);
  for (let off = 16; off + 4 <= end; off += 4) compatible.push(ascii(bytes, off, 4));

  if (HEIC_BRANDS.has(major)) return typeOf("image/heic");
  if (AVIF_BRANDS.has(major)) return null;
  if (GENERIC_HEIF_BRANDS.has(major)) {
    if (compatible.some((b) => AVIF_BRANDS.has(b))) return null;
    return compatible.some((b) => HEIC_BRANDS.has(b)) ? typeOf("image/heic") : typeOf("image/heif");
  }
  return null;
}

/** "%PDF-" must appear within the first 1024 bytes (PDF spec tolerance for leading junk). */
function isPdf(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024) - 5;
  for (let i = 0; i <= limit; i++) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
  }
  return false;
}

export function sniffFileType(bytes: Uint8Array): SniffedType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return typeOf("image/jpeg");
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return typeOf("image/png");
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return typeOf("image/webp");
  const heif = sniffHeif(bytes);
  if (heif) return heif;
  if (isPdf(bytes)) return typeOf("application/pdf");
  return null;
}
