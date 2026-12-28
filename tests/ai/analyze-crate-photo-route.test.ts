import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ai/analyze-crate-photo/route";
import type { CrateAnalysis } from "@/lib/ai/crate-analysis";
import { AiError } from "@/lib/ai/errors";
import { assertAiConfigured, generateStructured } from "@/lib/ai/gemini";
import { AnalyzeCratePhotoResponseSchema, ApiErrorBodySchema, MAX_DRAFT_CANDIDATES, UPLOAD_LIMITS } from "@/lib/contracts";
import * as crop from "@/lib/storage/crop";
import { getServiceClient } from "@/lib/supabase/server";
import type * as SupabaseServerModule from "@/lib/supabase/server";
import { createFakeSupabase, FAKE_SUPABASE_URL, opArgs, type FakeResult, type QueryCall, type UploadCall } from "../support/fake-supabase";
import { asOwner, asStaff, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof SupabaseServerModule>()), getServiceClient: vi.fn() }));
vi.mock("@/lib/ai/gemini", () => ({ generateStructured: vi.fn(), assertAiConfigured: vi.fn() }));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DANIELA = { id: "11111111-1111-4111-8111-111111111111", product_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const NARANJA = { id: "22222222-2222-4222-8222-222222222222", product_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const DONE = { id: "33333333-3333-4333-8333-333333333333", product_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
const PIMIENTO = { id: "44444444-4444-4444-8444-444444444444", product_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" };
const PUBLISHED_DONE = { id: "55555555-5555-4555-8555-555555555555", product_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" };
const NOW = new Date("2026-12-16T10:00:00Z");

const DRAFT_ROWS = [
  {
    id: DANIELA.id,
    product_id: DANIELA.product_id,
    raw_product_name: "TOM. DANIELA",
    brand_name: "Agroebro",
    crates_bought: 50,
    crates_unloaded: 35,
    products: { name: "Tomate daniela", category_bracket: "Hortaliza" },
  },
  {
    id: NARANJA.id,
    product_id: NARANJA.product_id,
    raw_product_name: "NARANJA NAVEL",
    brand_name: "Huerta Pérez",
    crates_bought: 20,
    crates_unloaded: 0,
    products: { name: "Naranja navel", category_bracket: "Fruta" },
  },
  {
    id: DONE.id,
    product_id: DONE.product_id,
    raw_product_name: "UVA",
    brand_name: null,
    crates_bought: 10,
    crates_unloaded: 10,
    products: { name: "Uva blanca", category_bracket: "Fruta" },
  },
];

/** Already published (price pushed) while 12 crates were still on the van. */
const PUBLISHED_ROWS = [
  {
    id: PIMIENTO.id,
    product_id: PIMIENTO.product_id,
    raw_product_name: "PIMIENTO ROJO",
    brand_name: "Agroebro",
    crates_bought: 30,
    crates_unloaded: 18,
    products: { name: "Pimiento rojo", category_bracket: "Hortaliza" },
  },
  {
    id: PUBLISHED_DONE.id,
    product_id: PUBLISHED_DONE.product_id,
    raw_product_name: "LIMON",
    brand_name: null,
    crates_bought: 8,
    crates_unloaded: 8,
    products: { name: "Limón", category_bracket: "Fruta" },
  },
];

let PHOTO: Buffer;
beforeAll(async () => {
  PHOTO = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 200, g: 40, b: 30 } } })
    .jpeg()
    .toBuffer();
});

function analysis(overrides: Partial<CrateAnalysis> = {}): CrateAnalysis {
  return {
    photo_usable: true,
    unusable_reason: "none",
    detected_crate_count: 15,
    detected_crate_brand: "AGROEBRO",
    detected_produce: "tomate",
    matched_invoice_line_id: DANIELA.id,
    confidence_score: 0.9,
    produce_box_2d: [200, 200, 800, 800],
    ...overrides,
  };
}

function mockGemini(result: CrateAnalysis | AiError) {
  vi.mocked(generateStructured).mockImplementation(async (opts) => {
    if (result instanceof Error) throw result;
    return opts.zodSchema.parse(result);
  });
}

const statusOf = (call: QueryCall) => opArgs(call, "eq").find((args) => args[0] === "status")?.[1];

function setup(options: { rows?: unknown[]; published?: unknown[]; upload?: (call: UploadCall) => FakeResult } = {}) {
  const fake = createFakeSupabase({
    query: (call: QueryCall) => {
      if (call.table !== "invoice_lines") return { data: [], error: null };
      if (call.ops.some((o) => o.op === "update")) return { data: [{ id: DANIELA.id }], error: null };
      if (statusOf(call) === "published") return { data: options.published ?? [], error: null };
      return { data: options.rows ?? DRAFT_ROWS, error: null };
    },
    upload: options.upload,
  });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  return fake;
}

function post(photo: File | null, lineIds?: string): Request {
  const form = new FormData();
  if (photo) form.append("photo", photo);
  if (lineIds !== undefined) form.append("invoice_line_ids", lineIds);
  return new Request("http://localhost/api/ai/analyze-crate-photo", { method: "POST", body: form });
}

// Copy into an ArrayBuffer-backed view (BlobPart does not accept SharedArrayBuffer-capable views).
const photoFile = (bytes: Uint8Array = PHOTO, name = "descarga.jpg") => new File([new Uint8Array(bytes)], name, { type: "image/jpeg" });

async function okBody(res: Response) {
  expect(res.status).toBe(200);
  return AnalyzeCratePhotoResponseSchema.parse(await res.json());
}

async function errorBody(res: Response) {
  return ApiErrorBodySchema.parse(await res.json()).error;
}

const updates = (queries: QueryCall[]) => queries.filter((q) => q.ops.some((o) => o.op === "update"));
const selects = (queries: QueryCall[]) => queries.filter((q) => q.table === "invoice_lines" && q.ops.some((o) => o.op === "select"));
const selectFor = (queries: QueryCall[], status: string) => selects(queries).find((q) => statusOf(q) === status);
const productImageUploads = (uploads: UploadCall[]) => uploads.filter((u) => u.bucket === "product-images");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  resetRequest();
  await asOwner();
  vi.mocked(assertAiConfigured).mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------

describe("POST /api/ai/analyze-crate-photo", () => {
  it("counts crates, matches the draft line, stores the photo and returns a 4:3 product image", async () => {
    const fake = setup();
    mockGemini(analysis());

    const body = await okBody(await POST(post(photoFile())));

    expect(body).toMatchObject({
      matched_invoice_line_id: DANIELA.id,
      detected_crate_count: 15,
      detected_crate_brand: "AGROEBRO",
      detected_produce: "tomate",
      remaining_unallocated_crates: 15,
      needs_shop_selection: true,
    });
    expect(body.confidence_score).toBe(1);
    expect(body.candidates.map((c) => c.invoice_line_id)).toEqual([DANIELA.id, NARANJA.id]); // fully unloaded line excluded
    expect(body.candidates[0]).toMatchObject({ product_name: "Tomate daniela", brand_name: "Agroebro", remaining_unallocated_crates: 15, score: 1 });

    // Raw photo -> private bucket, referenced as "<bucket>/<path>".
    expect(body.photo_url).toMatch(/^unloading-photos\/\d{4}\/\d{2}\/\d{2}\/[0-9a-f-]{36}\.jpg$/);
    const raw = fake.uploads.find((u) => u.bucket === "unloading-photos");
    expect(raw && Buffer.from(raw.body).equals(PHOTO)).toBe(true);

    // Cropped product image -> public bucket under the product folder, 800×600 WebP.
    expect(body.product_image_url).toMatch(
      new RegExp(`^${FAKE_SUPABASE_URL}/storage/v1/object/public/product-images/products/${DANIELA.product_id}/[0-9a-f-]{36}\\.webp$`),
    );
    const crop = fake.uploads.find((u) => u.bucket === "product-images");
    expect(crop && (crop.options as { contentType: string }).contentType).toBe("image/webp");
    const meta = await sharp(Buffer.from(crop?.body ?? new Uint8Array())).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", 800, 600]);

    // The match is only a proposal: the crop is returned, never written to a line here.
    // confirmUnloading attaches it to the line the owner actually confirms.
    expect(updates(fake.queries)).toHaveLength(0);

    // Drafts, plus lines published in the last 7 days (crates may still be on the van).
    expect(selects(fake.queries)).toHaveLength(2);
    const published = selectFor(fake.queries, "published");
    expect(published && opArgs(published, "gte")).toEqual([["published_at", "2026-12-09T10:00:00.000Z"]]);
    expect(published && opArgs(published, "in")).toEqual([]);

    // Gemini saw the normalised JPEG and only the candidates with crates left.
    const [opts] = vi.mocked(generateStructured).mock.calls[0];
    expect(opts.parts[0].inlineData?.mimeType).toBe("image/jpeg");
    expect(opts.parts[1].text).toContain(DANIELA.id);
    expect(opts.parts[1].text).not.toContain(DONE.id);
  });

  it("returns 422 UNREADABLE_PHOTO with an actionable Spanish message", async () => {
    const fake = setup();
    mockGemini(analysis({ photo_usable: false, unusable_reason: "too_dark", detected_crate_count: 0, matched_invoice_line_id: null }));
    const res = await POST(post(photoFile()));
    expect(res.status).toBe(422);
    const error = await errorBody(res);
    expect(error.code).toBe("UNREADABLE_PHOTO");
    expect(error.message).toMatch(/oscura/);
    expect(fake.uploads).toHaveLength(0);
    expect(updates(fake.queries)).toHaveLength(0);
  });

  it("treats a usable photo with zero crates as unreadable", async () => {
    setup();
    mockGemini(analysis({ detected_crate_count: 0 }));
    const res = await POST(post(photoFile()));
    expect(res.status).toBe(422);
    expect((await errorBody(res)).message).toMatch(/No se ven cajas/);
  });

  it("rejects images that cannot be decoded or have an unsupported format before calling Gemini", async () => {
    setup();
    mockGemini(analysis());
    const broken = await POST(post(photoFile(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]))));
    expect(broken.status).toBe(422);
    expect((await errorBody(broken)).message).toMatch(/dañada/);

    const pdfPhoto = await POST(post(new File(["%PDF-1.7"], "scan.pdf", { type: "image/jpeg" })));
    expect(pdfPhoto.status).toBe(422);
    expect((await errorBody(pdfPhoto)).message).toMatch(/Formato/);
    expect(generateStructured).not.toHaveBeenCalled();
  });

  it("returns 409 NO_DRAFT_LINES when nothing is pending unloading", async () => {
    setup({ rows: [DRAFT_ROWS[2]], published: [PUBLISHED_ROWS[1]] });
    mockGemini(analysis());
    const res = await POST(post(photoFile()));
    expect(res.status).toBe(409);
    expect((await errorBody(res)).code).toBe("NO_DRAFT_LINES");
    expect(generateStructured).not.toHaveBeenCalled();
  });

  it("restricts candidates to the given invoice_line_ids", async () => {
    const fake = setup();
    mockGemini(analysis());
    await okBody(await POST(post(photoFile(), JSON.stringify([DANIELA.id.toUpperCase(), DANIELA.id]))));
    const draft = selectFor(fake.queries, "draft");
    const published = selectFor(fake.queries, "published");
    expect(draft && opArgs(draft, "in")).toEqual([["id", [DANIELA.id]]]);
    // Explicit ids from the owner's workspace bound the published lines: no time window.
    expect(published && opArgs(published, "in")).toEqual([["id", [DANIELA.id]]]);
    expect(published && opArgs(published, "gte")).toEqual([]);
  });

  it("offers published lines that still have crates to unload", async () => {
    setup({ published: PUBLISHED_ROWS });
    mockGemini(analysis({ detected_produce: "pimiento rojo", detected_crate_count: 12, matched_invoice_line_id: PIMIENTO.id, confidence_score: 0.9 }));
    const body = await okBody(await POST(post(photoFile())));
    expect(body.matched_invoice_line_id).toBe(PIMIENTO.id);
    expect(body.remaining_unallocated_crates).toBe(12);
    const ids = body.candidates.map((c) => c.invoice_line_id);
    expect(ids).toContain(PIMIENTO.id);
    expect(ids).not.toContain(PUBLISHED_DONE.id); // fully unloaded
    const [opts] = vi.mocked(generateStructured).mock.calls[0];
    expect(opts.parts[1].text).toContain(PIMIENTO.id);
  });

  it("accepts a published line passed explicitly in invoice_line_ids", async () => {
    setup({ rows: [], published: [PUBLISHED_ROWS[0]] });
    mockGemini(analysis({ detected_produce: "pimiento", matched_invoice_line_id: PIMIENTO.id }));
    const body = await okBody(await POST(post(photoFile(), JSON.stringify([PIMIENTO.id]))));
    expect(body.matched_invoice_line_id).toBe(PIMIENTO.id);
  });

  it("validates invoice_line_ids", async () => {
    setup();
    const notJson = await POST(post(photoFile(), "not json"));
    expect(notJson.status).toBe(400);
    expect(await errorBody(notJson)).toEqual({ code: "VALIDATION_ERROR", message: "«invoice_line_ids» debe ser un array JSON de ids." });
    const res = await POST(post(photoFile(), JSON.stringify(["not-a-uuid"])));
    expect(res.status).toBe(400);
    expect(await errorBody(res)).toMatchObject({ code: "VALIDATION_ERROR", message: "«invoice_line_ids» no es válido." });
  });

  it("never fails because of the backlog size: a list longer than MAX_DRAFT_CANDIDATES falls back to the default candidates", async () => {
    const fake = setup();
    mockGemini(analysis());
    const backlog = Array.from({ length: MAX_DRAFT_CANDIDATES + 1 }, () => randomUUID());
    const body = await okBody(await POST(post(photoFile(), JSON.stringify([DANIELA.id, ...backlog]))));
    expect(body.matched_invoice_line_id).toBe(DANIELA.id);
    const draft = selectFor(fake.queries, "draft");
    const published = selectFor(fake.queries, "published");
    expect(draft && opArgs(draft, "in")).toEqual([]);
    expect(published && opArgs(published, "gte")).toEqual([["published_at", "2026-12-09T10:00:00.000Z"]]);
  });

  it("503 DB_UNAVAILABLE when the candidate lines cannot be read, before calling Gemini", async () => {
    vi.mocked(getServiceClient).mockReturnValue(createFakeSupabase({ query: () => ({ data: null, error: { message: "timeout" } }) }).client);
    mockGemini(analysis());
    const res = await POST(post(photoFile()));
    expect(res.status).toBe(503);
    expect(await errorBody(res)).toEqual({ code: "DB_UNAVAILABLE", message: "No se pudo acceder a la base de datos. Inténtalo de nuevo." });
    expect(generateStructured).not.toHaveBeenCalled();
  });

  it("ignores an id Gemini invented and falls back to the deterministic ranking", async () => {
    setup();
    mockGemini(
      analysis({ detected_produce: "naranjas", detected_crate_brand: "Huerta Perez", matched_invoice_line_id: randomUUID(), confidence_score: 0.99 }),
    );
    const body = await okBody(await POST(post(photoFile())));
    expect(body.matched_invoice_line_id).toBe(NARANJA.id);
    expect(body.remaining_unallocated_crates).toBe(20);
    expect(body.confidence_score).toBe(0.75);
  });

  it("keeps a confident AI pick the ranking disagrees with and leaves the line untouched", async () => {
    const fake = setup();
    mockGemini(analysis({ matched_invoice_line_id: NARANJA.id, confidence_score: 0.8 }));
    const body = await okBody(await POST(post(photoFile())));
    expect(body.matched_invoice_line_id).toBe(NARANJA.id);
    expect(body.confidence_score).toBe(0.4); // below 0.5: the UI asks the owner to confirm
    expect(body.product_image_url).toContain(`/products/${NARANJA.product_id}/`);
    expect(updates(fake.queries)).toHaveLength(0);
  });

  it("never attaches the crop to a low-confidence guess", async () => {
    // Deterministic-only match (25 crates > 20 left): confidence = score × 0.75, between the old
    // 0.5 write threshold and the UI's 0.6 auto-select, where the owner is asked to pick.
    const fake = setup();
    mockGemini(analysis({ detected_produce: "naranja", detected_crate_brand: null, detected_crate_count: 25, matched_invoice_line_id: null, confidence_score: 0.2 }));
    const body = await okBody(await POST(post(photoFile())));
    expect(body.matched_invoice_line_id).toBe(NARANJA.id);
    expect(body.confidence_score).toBe(0.57); // score × 0.75: between the old 0.5 write threshold and the UI 0.6 auto-select
    expect(body.product_image_url).not.toBeNull();
    expect(updates(fake.queries)).toHaveLength(0);
  });

  it("returns no product image when the model sees no produce", async () => {
    const fake = setup();
    mockGemini(analysis({ produce_box_2d: null }));
    const closedBoxes = await okBody(await POST(post(photoFile())));
    expect(closedBoxes.product_image_url).toBeNull();
    expect(closedBoxes.photo_url).not.toBeNull(); // the raw photo is still kept
    expect(closedBoxes.matched_invoice_line_id).toBe(DANIELA.id);

    mockGemini(analysis({ detected_produce: null }));
    expect((await okBody(await POST(post(photoFile())))).product_image_url).toBeNull();

    mockGemini(analysis({ produce_box_2d: [500, 100, 400, 200] })); // degenerate box
    expect((await okBody(await POST(post(photoFile())))).product_image_url).toBeNull();

    expect(productImageUploads(fake.uploads)).toHaveLength(0);
    expect(fake.uploads.filter((u) => u.bucket === "unloading-photos")).toHaveLength(3);
  });

  it("returns the analysis without a product image when the crop upload fails", async () => {
    const fake = setup({
      upload: (call) =>
        call.bucket === "product-images"
          ? { data: null, error: { message: "quota exceeded" } }
          : { data: { id: "x", path: call.path, fullPath: `${call.bucket}/${call.path}` }, error: null },
    });
    mockGemini(analysis());
    const body = await okBody(await POST(post(photoFile())));
    expect(body.product_image_url).toBeNull();
    expect(body.photo_url).not.toBeNull();
    expect(body.matched_invoice_line_id).toBe(DANIELA.id);
    expect(updates(fake.queries)).toHaveLength(0);
  });

  it("returns the analysis with photo_url null when the raw photo upload fails", async () => {
    setup({ upload: () => ({ data: null, error: { message: "down" } }) });
    mockGemini(analysis());
    const body = await okBody(await POST(post(photoFile())));
    expect(body.photo_url).toBeNull();
    expect(body.product_image_url).toBeNull();
  });

  it("maps AI failures to HTTP errors", async () => {
    setup();
    mockGemini(new AiError("AI_RATE_LIMITED", "429", true));
    const limited = await POST(post(photoFile()));
    expect(limited.status).toBe(429);

    mockGemini(new AiError("AI_INVALID_INPUT", "400"));
    const invalid = await POST(post(photoFile()));
    expect(invalid.status).toBe(422);
    expect((await errorBody(invalid)).code).toBe("UNREADABLE_PHOTO");

    mockGemini(new AiError("AI_TIMEOUT", "slow", true));
    const slow = await POST(post(photoFile()));
    expect(slow.status).toBe(504);
    expect(await errorBody(slow)).toEqual({ code: "AI_TIMEOUT", message: "La lectura ha tardado demasiado. Vuelve a intentarlo." });
  });

  it("requires an owner session (real cookie check) and a photo", async () => {
    await asStaff(1);
    const staff = await POST(post(photoFile()));
    expect(staff.status).toBe(403);
    expect(await errorBody(staff)).toEqual({ code: "FORBIDDEN", message: "Solo el encargado puede hacer esto." });
    resetRequest();
    expect((await POST(post(photoFile()))).status).toBe(401);
    expect(generateStructured).not.toHaveBeenCalled();

    await asOwner();
    setup();
    const missing = await POST(post(null));
    expect(missing.status).toBe(400);
    expect(await errorBody(missing)).toEqual({ code: "VALIDATION_ERROR", message: "Falta la foto de las cajas (campo «photo»)." });
  });

  it("rejects photos over 4 MB", async () => {
    setup();
    const big = new Uint8Array(UPLOAD_LIMITS.bytesPerFile + 1);
    big.set([0xff, 0xd8, 0xff, 0xe0]);
    const res = await POST(post(photoFile(big)));
    expect(res.status).toBe(413);
    expect(await errorBody(res)).toEqual({ code: "FILE_TOO_LARGE", message: "La foto supera 4 MB. Hazla con menos resolución." });
  });
});

describe("a server without its picture library", () => {
  it("says that it cannot read photos and what to do instead of blaming the photo", async () => {
    setup();
    vi.spyOn(crop, "imageLibrary").mockRejectedValue(new Error('Could not load the "sharp" module'));
    const res = await POST(post(photoFile()));
    expect(res.status).toBe(503);
    expect(ApiErrorBodySchema.parse(await res.json()).error).toMatchObject({ code: "PHOTOS_UNAVAILABLE", message: expect.stringMatching(/no puede leer fotos.*No se ha guardado nada.*a mano/) });
    expect(generateStructured).not.toHaveBeenCalled();
  });
});
