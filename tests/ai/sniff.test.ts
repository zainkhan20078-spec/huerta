import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { displayFileName, readIncomingFile } from "@/lib/storage/incoming";
import { IMAGE_MIMES, INVOICE_MIMES, sniffFileType } from "@/lib/storage/sniff";

const bytes = (...parts: Array<number[] | string>) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));

/** ISO-BMFF ftyp box: size, "ftyp", major brand, minor version, compatible brands. */
function ftyp(major: string, compatible: string[]): Uint8Array {
  const size = 16 + compatible.length * 4;
  return bytes([0, 0, 0, size], "ftyp", major, [0, 0, 0, 0], ...compatible);
}

describe("sniffFileType", () => {
  it("detects JPEG, PNG and WebP signatures", () => {
    expect(sniffFileType(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(sniffFileType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toEqual({ mime: "image/png", ext: "png" });
    expect(sniffFileType(bytes("RIFF", [0x24, 0, 0, 0], "WEBPVP8 "))).toEqual({ mime: "image/webp", ext: "webp" });
  });

  it("detects HEIC/HEIF by ftyp brands and rejects AVIF and video", () => {
    expect(sniffFileType(ftyp("heic", ["mif1", "heic"]))?.mime).toBe("image/heic");
    expect(sniffFileType(ftyp("mif1", ["mif1", "heic"]))?.mime).toBe("image/heic");
    expect(sniffFileType(ftyp("mif1", ["mif1"]))?.mime).toBe("image/heif");
    expect(sniffFileType(ftyp("avif", ["mif1", "avif"]))).toBeNull();
    expect(sniffFileType(ftyp("mif1", ["mif1", "avif"]))).toBeNull();
    expect(sniffFileType(ftyp("isom", ["isom", "mp41"]))).toBeNull();
  });

  it("detects PDF headers within the first 1024 bytes only", () => {
    expect(sniffFileType(bytes("%PDF-1.7\n"))).toEqual({ mime: "application/pdf", ext: "pdf" });
    expect(sniffFileType(bytes(new Array<number>(100).fill(0x20), "%PDF-1.4"))?.mime).toBe("application/pdf");
    expect(sniffFileType(bytes(new Array<number>(1100).fill(0x20), "%PDF-1.4"))).toBeNull();
  });

  it("rejects unknown, empty and truncated content", () => {
    expect(sniffFileType(bytes("hello world"))).toBeNull();
    expect(sniffFileType(new Uint8Array())).toBeNull();
    expect(sniffFileType(bytes([0xff, 0xd8]))).toBeNull();
    expect(sniffFileType(bytes("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
  });

  it("recognises real encoder output", async () => {
    const base = () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#15803d" } });
    expect(sniffFileType(await base().jpeg().toBuffer())?.mime).toBe("image/jpeg");
    expect(sniffFileType(await base().png().toBuffer())?.mime).toBe("image/png");
    expect(sniffFileType(await base().webp().toBuffer())?.mime).toBe("image/webp");
  });
});

describe("readIncomingFile", () => {
  const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0], "rest-of-jpeg");

  it("accepts an allowed type by content and ignores the declared MIME", async () => {
    const result = await readIncomingFile(new File([jpeg], "factura.png", { type: "image/png" }), INVOICE_MIMES, "archivo-1");
    expect(result.ok && result.file.mime).toBe("image/jpeg");
    expect(result.ok && result.file.name).toBe("factura.png");
  });

  it("rejects spoofed files whose bytes do not match an allowed type", async () => {
    const result = await readIncomingFile(new File(["MZ not an image"], "foto.jpg", { type: "image/jpeg" }), IMAGE_MIMES, "foto");
    expect(result).toMatchObject({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
  });

  it("rejects PDFs where only images are allowed", async () => {
    const result = await readIncomingFile(new File(["%PDF-1.7"], "x.pdf"), IMAGE_MIMES, "foto");
    expect(result).toMatchObject({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
  });

  it("enforces the size limit and rejects empty files", async () => {
    expect(await readIncomingFile(new File([jpeg], "big.jpg"), IMAGE_MIMES, "f", 8)).toMatchObject({ ok: false, code: "FILE_TOO_LARGE" });
    expect(await readIncomingFile(new File([], "empty.jpg"), IMAGE_MIMES, "f")).toMatchObject({ ok: false, code: "EMPTY_FILE" });
  });

  it("sanitises display names", () => {
    expect(displayFileName("C:\\fakepath\\factura 1.jpg", "x")).toBe("factura 1.jpg");
    expect(displayFileName("../../etc/passwd", "x")).toBe("passwd");
    expect(displayFileName("  \u0000 ", "archivo-3")).toBe("archivo-3");
  });
});
