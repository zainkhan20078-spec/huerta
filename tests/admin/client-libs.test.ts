import { afterEach, describe, expect, it, vi } from "vitest";
import type { DraftEdit } from "@/lib/admin/drafts";
import { analyzeCratePhoto, invoiceFileErrors, parseInvoices, uploadBatches } from "@/lib/client/ai-api";
import { classifyUpload, fitWithin, ImageCompressionError, prepareUploads, toJpegName } from "@/lib/client/compress-image";
import { createDraftEditsStore, DRAFT_EDIT_TTL_MS, DRAFT_EDITS_STORAGE_KEY, type KeyValueStorage } from "@/lib/client/draft-edits-store";
import { MAX_DRAFT_CANDIDATES, UPLOAD_LIMITS, type ParseInvoicesResponse } from "@/lib/contracts";
import { uuid } from "./fixtures";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bytes = (n: number) => new Uint8Array(n);

// ---------------------------------------------------------------------------
// compress-image
// ---------------------------------------------------------------------------

describe("compress-image helpers", () => {
  it("classifies uploads by MIME type with an extension fallback", () => {
    expect(classifyUpload({ name: "a.jpg", type: "image/jpeg" })).toBe("image");
    expect(classifyUpload({ name: "IMG_1.HEIC", type: "" })).toBe("image");
    expect(classifyUpload({ name: "albaran.pdf", type: "application/pdf" })).toBe("pdf");
    expect(classifyUpload({ name: "albaran.PDF", type: "" })).toBe("pdf");
    expect(classifyUpload({ name: "notes.txt", type: "text/plain" })).toBe("unsupported");
  });

  it("fits the longest side within 1600 px without upscaling", () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(0, 0, 1600)).toEqual({ width: 1, height: 1 });
  });

  it("renames to .jpg", () => {
    expect(toJpegName("IMG_0001.HEIC")).toBe("IMG_0001.jpg");
    expect(toJpegName("factura")).toBe("factura.jpg");
    expect(toJpegName(".png")).toBe("foto.jpg");
  });
});

describe("prepareUploads", () => {
  it("enforces the file count and types", async () => {
    await expect(prepareUploads([], { accept: "images-and-pdf" })).rejects.toMatchObject({ code: "NO_FILES" });
    const nine = Array.from({ length: 9 }, (_, i) => new File([bytes(1)], `${i}.pdf`, { type: "application/pdf" }));
    await expect(prepareUploads(nine, { accept: "images-and-pdf" })).rejects.toMatchObject({ code: "TOO_MANY_FILES" });
    await expect(prepareUploads([new File([bytes(1)], "a.txt", { type: "text/plain" })], { accept: "images-and-pdf" })).rejects.toBeInstanceOf(ImageCompressionError);
    await expect(prepareUploads([new File([bytes(1)], "a.pdf", { type: "application/pdf" })], { accept: "images" })).rejects.toMatchObject({ code: "UNSUPPORTED_TYPE" });
  });

  it("passes PDFs through untouched and rejects oversized ones", async () => {
    const pdf = new File([bytes(10)], "albaran.pdf", { type: "application/pdf" });
    const progress = vi.fn();
    expect(await prepareUploads([pdf], { accept: "images-and-pdf", onProgress: progress })).toEqual([pdf]);
    expect(progress).toHaveBeenCalledWith(1, 1);
    const big = new File([bytes(5 * 1024 * 1024)], "big.pdf", { type: "application/pdf" });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const err = await prepareUploads([big], { accept: "images-and-pdf" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "FILE_TOO_LARGE", fileName: "big.pdf" });
    expect((err as Error).message).toBe("El PDF «big.pdf» pesa 5 MB (máximo 4 MB).");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends the original when the browser cannot decode it (e.g. HEIC) and it fits", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new DOMException("decode", "InvalidStateError")));
    const heic = new File([bytes(1000)], "IMG.heic", { type: "image/heic" });
    expect(await prepareUploads([heic], { accept: "images" })).toEqual([heic]);
    const bigHeic = new File([bytes(UPLOAD_LIMITS.bytesPerFile + 1)], "IMG.heic", { type: "image/heic" });
    const err = await prepareUploads([bigHeic], { accept: "images" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImageCompressionError);
    expect(err).toMatchObject({ code: "DECODE_FAILED", fileName: "IMG.heic" });
    expect((err as Error).message).toMatch(/HEIC/);
  });

  it("resizes decodable photos to a 1600 px JPEG", async () => {
    const close = vi.fn();
    const drawImage = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 4000, height: 3000, close }));
    class FakeOffscreenCanvas {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return { fillStyle: "", fillRect: vi.fn(), drawImage };
      }
      convertToBlob(opts: { type: string; quality: number }) {
        return Promise.resolve(new Blob([bytes(500)], { type: opts.type }));
      }
    }
    vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
    const photo = new File([bytes(3_000_000)], "crates.png", { type: "image/png" });
    const [out] = await prepareUploads([photo], { accept: "images" });
    expect(out.name).toBe("crates.jpg");
    expect(out.type).toBe("image/jpeg");
    expect(out.size).toBe(500);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);
    expect(close).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// ai-api
// ---------------------------------------------------------------------------

const MB = 1024 * 1024;
const pdf = (name: string, size: number) => new File([bytes(size)], name, { type: "application/pdf" });

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function readInvoice(file: string): ParseInvoicesResponse["invoices"][number] {
  return { invoice_id: uuid(), supplier_name: "Frutas Ebro SL", invoice_number: file, duplicate: false, source_files: [file], lines: [] };
}

/** Answers each request with what `answer` returns for its file names (a fresh Response per call). */
function fetchByFiles(answer: (files: string[]) => Response) {
  return vi.fn((_url: string, init: RequestInit) => {
    const files = (init.body as FormData).getAll("files").map((f) => (f as File).name);
    return Promise.resolve(answer(files));
  });
}

/** Never answers; rejects with the signal's reason once the deadline aborts it (like a real fetch). */
function hangingFetch() {
  return vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
  );
}

const AI_TIMEOUT = { error: { code: "AI_TIMEOUT", message: "La lectura ha tardado demasiado. Inténtalo de nuevo." } };

describe("uploadBatches", () => {
  it("keeps every request within the per-request bytes and files", () => {
    const a = pdf("a.pdf", 3 * MB);
    const b = pdf("b.pdf", 3 * MB);
    const c = pdf("c.pdf", 1 * MB);
    const d = pdf("d.pdf", 1);
    expect(uploadBatches([a, b])).toEqual([[a], [b]]);
    // 3 MB + 1 MB is exactly the limit; one more byte starts a new request.
    expect(uploadBatches([a, c, d])).toEqual([[a, c], [d]]);
    const nine = Array.from({ length: 9 }, (_, i) => pdf(`${i}.pdf`, 10));
    expect(uploadBatches(nine).map((batch) => batch.length)).toEqual([UPLOAD_LIMITS.filesPerRequest, 1]);
    expect(uploadBatches([])).toEqual([]);
  });
});

describe("parseInvoices", () => {
  it("sends two 3 MB PDFs as two requests of at most 4 MB and merges the facturas", async () => {
    const files = await prepareUploads([pdf("a.pdf", 3 * MB), pdf("b.pdf", 3 * MB)], { accept: "images-and-pdf" });
    const fetchImpl = fetchByFiles((names) => jsonResponse(200, { invoices: names.map(readInvoice), errors: [] }));

    const res = await parseInvoices(uploadBatches(files), { fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(url).toBe("/api/ai/parse-invoices");
      const sent = (init.body as FormData).getAll("files") as File[];
      expect(sent.reduce((acc, f) => acc + f.size, 0)).toBeLessThanOrEqual(UPLOAD_LIMITS.bytesPerRequest);
    }
    expect(res.ok && res.data.invoices.map((i) => i.invoice_number)).toEqual(["a.pdf", "b.pdf"]);
  });

  it("keeps the facturas already read when a later request fails, listing that request's files", async () => {
    const fetchImpl = fetchByFiles((names) => (names[0] === "a.pdf" ? jsonResponse(200, { invoices: [readInvoice("a.pdf")], errors: [] }) : jsonResponse(504, AI_TIMEOUT)));
    const res = await parseInvoices([[pdf("a.pdf", 10)], [pdf("b.pdf", 10)]], { fetchImpl });
    expect(res).toEqual({
      ok: true,
      data: { invoices: [expect.objectContaining({ invoice_number: "a.pdf" })], errors: [{ file: "b.pdf", ...AI_TIMEOUT.error }] },
    });
  });

  it("fails with every file's reason when no request read anything", async () => {
    const blurry = [{ file: "a.pdf", code: "BLURRY", message: "La foto está movida o desenfocada." }];
    const fetchImpl = fetchByFiles((names) =>
      names[0] === "a.pdf"
        ? jsonResponse(422, { error: { code: "NO_READABLE_INVOICES", message: "No se ha podido leer ninguna factura.", details: { errors: blurry } } })
        : jsonResponse(504, AI_TIMEOUT),
    );
    const res = await parseInvoices([[pdf("a.pdf", 10)], [pdf("b.pdf", 10)]], { fetchImpl });
    expect(res).toMatchObject({ ok: false, status: 422, code: "NO_READABLE_INVOICES" });
    expect(res.ok ? [] : invoiceFileErrors(res.details)).toEqual([...blurry, { file: "b.pdf", ...AI_TIMEOUT.error }]);
  });

  it("stops at an expired session instead of sending the other requests", async () => {
    const fetchImpl = fetchByFiles(() => jsonResponse(401, { error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } }));
    const res = await parseInvoices([[pdf("a.pdf", 10)], [pdf("b.pdf", 10)]], { fetchImpl });
    expect(res).toEqual({ ok: false, status: 401, code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("answers exactly what the server said for a single request, per-file reasons included", async () => {
    const errors = [{ file: "factura.jpg", code: "BLURRY", message: "La foto está movida o desenfocada. Repítela con buena luz." }];
    const fetchImpl = fetchByFiles(() =>
      jsonResponse(422, { error: { code: "NO_READABLE_INVOICES", message: "No se ha podido leer ninguna factura. Revisa los avisos de cada archivo.", details: { errors } } }),
    );
    const res = await parseInvoices([[pdf("factura.pdf", 10)]], { fetchImpl });
    expect(res).toEqual({ ok: false, status: 422, code: "NO_READABLE_INVOICES", message: expect.stringMatching(/avisos de cada archivo/), details: { errors } });
    expect(res.ok ? [] : invoiceFileErrors(res.details)).toEqual(errors);
  });

  it("sends every file of a request under the 'files' field", async () => {
    const fetchImpl = fetchByFiles(() => jsonResponse(200, { invoices: [], errors: [] }));
    expect(await parseInvoices([[pdf("a.pdf", 5), pdf("b.pdf", 5)]], { fetchImpl })).toEqual({ ok: true, data: { invoices: [], errors: [] } });
    expect(((fetchImpl.mock.calls[0][1] as RequestInit).body as FormData).getAll("files")).toHaveLength(2);
  });

  it("rejects success bodies that break the contract, network failures and the deadline", async () => {
    const batch = [[pdf("a.pdf", 5)]];
    expect(await parseInvoices(batch, { fetchImpl: fetchByFiles(() => jsonResponse(200, { invoices: "nope" })) })).toMatchObject({ ok: false, code: "INVALID_RESPONSE" });
    expect(await parseInvoices(batch, { fetchImpl: vi.fn().mockRejectedValue(new TypeError("fetch failed")) })).toMatchObject({ ok: false, code: "NETWORK" });
    expect(await parseInvoices(batch, { fetchImpl: hangingFetch(), timeoutMs: 20 })).toEqual({
      ok: false,
      status: null,
      code: "TIMEOUT",
      message: "La lectura está tardando demasiado. Revisa la cobertura e inténtalo de nuevo.",
    });
  });

  it("reads per-file errors defensively", () => {
    expect(invoiceFileErrors(undefined)).toEqual([]);
    expect(invoiceFileErrors({ reason: "blurry" })).toEqual([]);
    expect(invoiceFileErrors({ errors: [{ file: "a.pdf" }] })).toEqual([]);
    expect(invoiceFileErrors({ errors: [{ file: "a.pdf", code: "X", message: "m" }], extra: 1 })).toEqual([{ file: "a.pdf", code: "X", message: "m" }]);
  });
});

describe("analyzeCratePhoto", () => {
  const photo = new File([bytes(10)], "crates.jpg", { type: "image/jpeg" });
  const okBody = (lineId: string | null) => ({
    matched_invoice_line_id: lineId,
    confidence_score: 0.92,
    detected_crate_count: 15,
    detected_crate_brand: "Huerta Sol",
    detected_produce: "tomate",
    remaining_unallocated_crates: 50,
    needs_shop_selection: true,
    photo_url: null,
    product_image_url: null,
    candidates: [],
  });

  it("posts the photo with the owner's line ids and parses the response", async () => {
    const lineId = uuid();
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, okBody(lineId)));
    expect(await analyzeCratePhoto(photo, [lineId], { fetchImpl })).toEqual({ ok: true, data: okBody(lineId) });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/ai/analyze-crate-photo");
    const form = init.body as FormData;
    expect(form.get("invoice_line_ids")).toBe(JSON.stringify([lineId]));
    expect(form.get("photo")).toBeInstanceOf(File);
  });

  it("sends no ids when there are none or more than MAX_DRAFT_CANDIDATES (the server then picks its default lines)", async () => {
    const sentIds = async (count: number) => {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, okBody(null)));
      await analyzeCratePhoto(photo, Array.from({ length: count }, () => uuid()), { fetchImpl });
      return ((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body as FormData).has("invoice_line_ids");
    };
    expect(await sentIds(0)).toBe(false);
    expect(await sentIds(MAX_DRAFT_CANDIDATES)).toBe(true);
    expect(await sentIds(MAX_DRAFT_CANDIDATES + 1)).toBe(false);
  });

  it("surfaces the server's Spanish error envelope (422 UNREADABLE_PHOTO)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(422, { error: { code: "UNREADABLE_PHOTO", message: "La foto está borrosa." } }));
    expect(await analyzeCratePhoto(photo, [], { fetchImpl })).toEqual({ ok: false, status: 422, code: "UNREADABLE_PHOTO", message: "La foto está borrosa." });
  });
});

// ---------------------------------------------------------------------------
// draft-edits-store
// ---------------------------------------------------------------------------

class MemoryStorage implements KeyValueStorage {
  readonly data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

const edit = (overrides: Partial<DraftEdit> = {}): DraftEdit => ({
  cost: 2,
  markupInput: "35",
  priceInput: "2,70",
  source: "markup",
  isPromo: false,
  updatedAt: 1_000,
  ...overrides,
});

describe("draft edits store", () => {
  it("persists edits, keeps snapshots stable and notifies subscribers", () => {
    const storage = new MemoryStorage();
    const store = createDraftEditsStore(() => storage);
    const listener = vi.fn();
    store.subscribe(listener);
    const first = store.getSnapshot();
    expect(store.getSnapshot()).toBe(first);

    store.set("line-1", edit({ priceInput: "3,10", source: "price" }), 1_000);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()["line-1"]).toMatchObject({ priceInput: "3,10" });
    expect(store.getSnapshot()).toBe(store.getSnapshot());

    const reopened = createDraftEditsStore(() => storage);
    expect(reopened.getSnapshot()["line-1"]).toMatchObject({ priceInput: "3,10", source: "price" });
    expect(store.getServerSnapshot()).toEqual({});
  });

  it("removes published lines and clears storage when empty", () => {
    const storage = new MemoryStorage();
    const store = createDraftEditsStore(() => storage);
    store.set("a", edit(), 1_000);
    store.set("b", edit(), 1_000);
    store.remove(["a"]);
    expect(Object.keys(store.getSnapshot())).toEqual(["b"]);
    store.remove(["b"]);
    expect(storage.data.has(DRAFT_EDITS_STORAGE_KEY)).toBe(false);
  });

  it("drops edits older than the TTL on the next write", () => {
    const store = createDraftEditsStore(() => new MemoryStorage());
    store.set("old", edit({ updatedAt: 0 }), 0);
    store.set("new", edit({ updatedAt: DRAFT_EDIT_TTL_MS + 1 }), DRAFT_EDIT_TTL_MS + 1);
    expect(Object.keys(store.getSnapshot())).toEqual(["new"]);
  });

  it("ignores corrupt or tampered storage", () => {
    const storage = new MemoryStorage();
    storage.setItem(DRAFT_EDITS_STORAGE_KEY, "{not json");
    expect(createDraftEditsStore(() => storage).getSnapshot()).toEqual({});
    storage.setItem(DRAFT_EDITS_STORAGE_KEY, JSON.stringify({ x: { cost: -1 } }));
    expect(createDraftEditsStore(() => storage).getSnapshot()).toEqual({});
  });

  it("works without storage (SSR / private mode) and survives quota errors", () => {
    const store = createDraftEditsStore(() => null);
    store.set("a", edit(), 1);
    expect(store.getSnapshot()).toHaveProperty("a");

    const throwing: KeyValueStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("quota", "QuotaExceededError");
      },
      removeItem: () => {},
    };
    const store2 = createDraftEditsStore(() => throwing);
    store2.set("a", edit(), 1);
    expect(store2.getSnapshot()).toHaveProperty("a");
  });

  it("reloads after another tab writes", () => {
    const storage = new MemoryStorage();
    const store = createDraftEditsStore(() => storage);
    expect(store.getSnapshot()).toEqual({});
    storage.setItem(DRAFT_EDITS_STORAGE_KEY, JSON.stringify({ z: edit() }));
    const listener = vi.fn();
    store.subscribe(listener);
    store.reload();
    expect(listener).toHaveBeenCalled();
    expect(store.getSnapshot()).toHaveProperty("z");
  });
});
