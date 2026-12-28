import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { POST } from "@/app/api/ai/parse-invoices/route";
import { AiError } from "@/lib/ai/errors";
import { assertAiConfigured, generateStructured } from "@/lib/ai/gemini";
import type { ExtractedLineItem, InvoiceExtraction } from "@/lib/ai/invoice-extraction";
import { ApiErrorBodySchema, ParseInvoicesResponseSchema, UPLOAD_LIMITS } from "@/lib/contracts";
import { getServiceClient } from "@/lib/supabase/server";
import type * as SupabaseServerModule from "@/lib/supabase/server";
import { createFakeSupabase, type FakeResult, type RpcCall, type UploadCall } from "../support/fake-supabase";
import { asOwner, asStaff, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof SupabaseServerModule>()), getServiceClient: vi.fn() }));
vi.mock("@/lib/ai/gemini", () => ({ generateStructured: vi.fn(), assertAiConfigured: vi.fn() }));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n1 0 obj\n");
const jpg = (name: string) => new File([JPEG], name, { type: "image/jpeg" });
const pdf = (name: string) => new File([PDF], name, { type: "application/pdf" });

function line(name: string, overrides: Partial<ExtractedLineItem> = {}): ExtractedLineItem {
  return {
    supplier_name: null,
    raw_product_name: name.toUpperCase(),
    normalized_product_name: name,
    category_bracket: "Fruta",
    brand_on_invoice: null,
    crates_bought: 5,
    total_weight_kg: 30,
    cost_per_kg: 1.2,
    line_total_eur: 36,
    ...overrides,
  };
}

function invoice(overrides: Partial<InvoiceExtraction>): InvoiceExtraction {
  return {
    is_invoice_document: true,
    readable: true,
    unreadable_reason: "none",
    supplier_name: "Frutas García S.L.",
    supplier_tax_id: null,
    invoice_number: "F-1",
    invoice_date: "2026-12-15",
    line_items: [line("Naranja navel")],
    ...overrides,
  };
}

/** Gemini answers by call label ("invoice#<n>", 1-based upload position); fixtures are validated by the real schema. */
function mockGemini(byLabel: Record<string, InvoiceExtraction | AiError>) {
  vi.mocked(generateStructured).mockImplementation(async (opts) => {
    const fixture = byLabel[opts.label];
    if (fixture instanceof Error) throw fixture;
    if (fixture === undefined) throw new Error(`unexpected Gemini call ${opts.label}`);
    return opts.zodSchema.parse(fixture);
  });
}

const RpcArgsSchema = z.object({
  p_payload: z.looseObject({
    supplier_name: z.string(),
    supplier_tax_id: z.string().nullable(),
    invoice_number: z.string().nullable(),
    invoice_date: z.string().nullable(),
    source_image_paths: z.array(z.string()),
    lines: z.array(
      z.looseObject({
        raw_product_name: z.string(),
        normalized_product_name: z.string(),
        total_weight_grams: z.number(),
        cost_per_kg: z.number(),
        markup_percent: z.number(),
        final_retail_price_per_kg: z.number(),
        needs_review: z.boolean(),
      }),
    ),
  }),
});

function payloadOf(call: RpcCall) {
  return RpcArgsSchema.parse(call.args).p_payload;
}

/** RPC stand-in: inserts every line and echoes it back. */
function ingestOk(duplicate = false) {
  return (call: RpcCall): FakeResult => ({
    data: {
      invoice_id: randomUUID(),
      duplicate,
      lines: payloadOf(call).lines.map((l) => ({
        invoice_line_id: randomUUID(),
        product_id: randomUUID(),
        product_name: l.normalized_product_name,
        needs_review: l.needs_review,
      })),
    },
    error: null,
  });
}

function setup(options: { rpc?: (call: RpcCall) => FakeResult; upload?: (call: UploadCall) => FakeResult; existing?: string[] } = {}) {
  const fake = createFakeSupabase({
    query: (call) => (call.table === "products" ? { data: (options.existing ?? []).map((name) => ({ name })), error: null } : { data: [], error: null }),
    rpc: options.rpc ?? ingestOk(),
    upload: options.upload,
  });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  return fake;
}

function post(entries: Array<File | string>): Request {
  const form = new FormData();
  for (const e of entries) form.append("files", e);
  return new Request("http://localhost/api/ai/parse-invoices", { method: "POST", body: form });
}

async function okBody(res: Response) {
  expect(res.status).toBe(200);
  return ParseInvoicesResponseSchema.parse(await res.json());
}

async function errorBody(res: Response) {
  return ApiErrorBodySchema.parse(await res.json()).error;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T10:00:00Z"));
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

describe("POST /api/ai/parse-invoices", () => {
  it("extracts, merges multi-page invoices and saves draft lines", async () => {
    const fake = setup({ existing: ["Tomate Daniela"] });
    mockGemini({
      "invoice#1": invoice({
        supplier_name: "Frutas García S.L.",
        supplier_tax_id: "B50123456",
        invoice_number: "F-2026/001",
        line_items: [
          line("tomate daniela", { category_bracket: "Hortaliza", brand_on_invoice: "Agroebro" }),
          line("Naranja navel", { crates_bought: 10, total_weight_kg: 150, cost_per_kg: 0.85, line_total_eur: 127.5 }),
        ],
      }),
      "invoice#2": invoice({
        supplier_name: "FRUTAS GARCIA SL",
        invoice_number: "F-2026/001",
        invoice_date: null,
        line_items: [line("Uva blanca", { crates_bought: 2, total_weight_kg: 18, cost_per_kg: 2, line_total_eur: 36 })],
      }),
      "invoice#3": invoice({
        supplier_name: "Hortalizas del Ebro",
        invoice_number: "A-77",
        line_items: [line("Patata agria", { category_bracket: "Hortaliza", crates_bought: 3, total_weight_kg: 75, cost_per_kg: 0.6, line_total_eur: 45 })],
      }),
    });

    const body = await okBody(await POST(post([jpg("pag1.jpg"), jpg("pag2.jpg"), pdf("albaran.pdf")])));

    expect(body.errors).toEqual([]);
    expect(body.invoices).toHaveLength(2);
    const [garcia, ebro] = body.invoices;
    expect(garcia.source_files).toEqual(["pag1.jpg", "pag2.jpg"]);
    expect(garcia.invoice_number).toBe("F-2026/001");
    expect(garcia.duplicate).toBe(false);
    expect(garcia.lines.map((l) => l.normalized_product_name)).toEqual(["Tomate Daniela", "Naranja navel", "Uva blanca"]);
    expect(garcia.lines[0]).toMatchObject({
      supplier_name: "Frutas García S.L.",
      brand_on_invoice: "Agroebro",
      crates_bought: 5,
      total_weight_kg: 30,
      cost_per_kg: 1.2,
      suggested_retail_price: 1.69,
      needs_review: false,
      review_reasons: [],
    });
    expect(garcia.lines[1].suggested_retail_price).toBe(1.2);
    expect(ebro.source_files).toEqual(["albaran.pdf"]);

    // One RPC per merged invoice, payload exactly as the contract.
    expect(fake.rpcCalls.map((c) => c.fn)).toEqual(["ingest_parsed_invoice", "ingest_parsed_invoice"]);
    const first = payloadOf(fake.rpcCalls[0]);
    expect(first).toMatchObject({ supplier_name: "Frutas García S.L.", supplier_tax_id: "B50123456", invoice_number: "F-2026/001", invoice_date: "2026-12-15" });
    expect(first.source_image_paths).toHaveLength(2);
    for (const ref of first.source_image_paths) expect(ref).toMatch(/^invoice-scans\/2026\/12\/16\/[0-9a-f-]{36}\.jpg$/);
    expect(first.lines[0]).toMatchObject({ total_weight_grams: 30_000, cost_per_kg: 1.2, markup_percent: 35, final_retail_price_per_kg: 1.69 });

    // Originals uploaded to the private bucket with the sniffed content type.
    expect(fake.uploads.map((u) => [u.bucket, (u.options as { contentType: string }).contentType])).toEqual([
      ["invoice-scans", "image/jpeg"],
      ["invoice-scans", "image/jpeg"],
      ["invoice-scans", "application/pdf"],
    ]);

    // One Gemini call per file with the existing product names in the prompt.
    const calls = vi.mocked(generateStructured).mock.calls.map(([opts]) => opts);
    expect(calls).toHaveLength(3);
    expect(calls[2].parts[0].inlineData?.mimeType).toBe("application/pdf");
    expect(calls[0].parts[1].text).toContain('"Tomate Daniela"');
    expect(calls.every((c) => c.deadlineAt !== undefined)).toBe(true);
  });

  it("reports per-file failures and still saves the readable invoices", async () => {
    setup();
    mockGemini({
      "invoice#1": invoice({ invoice_number: "1" }),
      "invoice#2": new AiError("AI_TIMEOUT", "slow", true),
      "invoice#3": invoice({ is_invoice_document: false, line_items: [] }),
      "invoice#5": invoice({ readable: false, unreadable_reason: "blurry", line_items: [] }),
      "invoice#6": invoice({
        invoice_number: "2",
        line_items: [line("Fresa", { crates_bought: 0 }), line("Trufa", { cost_per_kg: 75, line_total_eur: null })],
      }),
    });

    const body = await okBody(
      await POST(post([jpg("ok.jpg"), jpg("slow.jpg"), jpg("foto.jpg"), new File(["just text"], "notas.txt"), jpg("borrosa.jpg"), jpg("lineas.jpg")])),
    );

    expect(body.invoices).toHaveLength(2);
    expect(body.errors.map((e) => [e.file, e.code])).toEqual([
      ["slow.jpg", "AI_TIMEOUT"],
      ["foto.jpg", "NOT_AN_INVOICE"],
      ["notas.txt", "UNSUPPORTED_FILE_TYPE"],
      ["borrosa.jpg", "UNREADABLE_IMAGE"],
      ["lineas.jpg", "INVALID_LINE"],
    ]);
    expect(body.errors[3].message).toMatch(/movida|desenfocada/);
    expect(body.errors[4].message).toMatch(/Fresa.*«Añadir a mano»/);
    const trufa = body.invoices[1].lines[0];
    expect(trufa.needs_review).toBe(true);
    expect(trufa.review_reasons.join(" ")).toMatch(/Coste por kg/);
    expect(vi.mocked(generateStructured)).toHaveBeenCalledTimes(5); // the .txt never reaches Gemini
  });

  it("returns 422 NO_READABLE_INVOICES when nothing could be used", async () => {
    const fake = setup();
    mockGemini({ "invoice#1": invoice({ readable: false, unreadable_reason: "too_dark", line_items: [] }) });

    const res = await POST(post([jpg("oscura.jpg"), new File(["%%"], "x.bin")]));
    expect(res.status).toBe(422);
    const error = await errorBody(res);
    expect(error.code).toBe("NO_READABLE_INVOICES");
    expect(z.object({ errors: z.array(z.object({ code: z.string() })) }).parse(error.details).errors.map((e) => e.code)).toEqual([
      "UNREADABLE_IMAGE",
      "UNSUPPORTED_FILE_TYPE",
    ]);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("says which line was left out and why when its crates would weigh too little", async () => {
    setup();
    mockGemini({ "invoice#1": invoice({ line_items: [line("Naranja navel"), line("Frambuesa", { crates_bought: 100, total_weight_kg: 5 })] }) });
    const res = await POST(post([jpg("bosque.jpg")]));
    const body = ParseInvoicesResponseSchema.parse(await res.json());
    expect(body.invoices[0].lines.map((l) => l.normalized_product_name)).toEqual(["Naranja navel"]);
    expect(body.errors).toEqual([
      {
        file: "bosque.jpg",
        code: "INVALID_LINE",
        message: "Línea «Frambuesa» descartada: salen 0,050 kg por caja y una caja pesa entre 0,1 y 500 kg: revisa cajas y kilos. Añádela con «Añadir a mano».",
      },
    ]);
  });

  it("says nothing was saved, and why, when every line was left out", async () => {
    const fake = setup();
    mockGemini({ "invoice#1": invoice({ line_items: [line("Frambuesa", { crates_bought: 100, total_weight_kg: 5 })] }) });
    const res = await POST(post([jpg("bosque.jpg")]));
    expect(res.status).toBe(422);
    const error = await errorBody(res);
    expect(error).toMatchObject({ code: "NO_SAVED_LINES", message: "No se ha guardado ninguna línea de las facturas. Añádelas con «Añadir a mano»." });
    expect(z.object({ errors: z.array(z.object({ message: z.string() })) }).parse(error.details).errors[0].message).toContain("«Frambuesa»");
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("returns 429 when every file hit the AI rate limit", async () => {
    setup();
    mockGemini({ "invoice#1": new AiError("AI_RATE_LIMITED", "429", true), "invoice#2": new AiError("AI_RATE_LIMITED", "429", true) });
    const res = await POST(post([jpg("a.jpg"), jpg("b.jpg")]));
    expect(res.status).toBe(429);
    expect((await errorBody(res)).code).toBe("AI_RATE_LIMITED");
  });

  it("keeps the extraction when storing the original scan fails", async () => {
    const fake = setup({ upload: () => ({ data: null, error: { message: "bucket not found" } }) });
    mockGemini({ "invoice#1": invoice({}) });

    const body = await okBody(await POST(post([jpg("a.jpg")])));
    expect(body.invoices).toHaveLength(1);
    expect(payloadOf(fake.rpcCalls[0]).source_image_paths).toEqual([]);
  });

  it("reports an identical re-scan as a duplicate with no new lines", async () => {
    setup({ rpc: ingestOk(true) });
    mockGemini({ "invoice#1": invoice({}) });
    const body = await okBody(await POST(post([jpg("a.jpg")])));
    expect(body.invoices[0].duplicate).toBe(true);
    expect(body.invoices[0].lines).toEqual([]); // nothing was stored by this scan
    expect(body.errors).toEqual([]); // every scanned line is already stored
  });

  /** The factura already holds the lines of an earlier scan (e.g. page 1 only). */
  function storedDuplicate(names: string[]) {
    return (): FakeResult => ({
      data: {
        invoice_id: randomUUID(),
        duplicate: true,
        lines: names.map((product_name) => ({ invoice_line_id: randomUUID(), product_id: randomUUID(), product_name, needs_review: false })),
      },
      error: null,
    });
  }

  it("reports the lines of a retaken page that a registered factura does not hold", async () => {
    setup({ rpc: storedDuplicate(["Naranja navel", "Tomate daniela"]) });
    mockGemini({
      "invoice#1": invoice({
        invoice_number: "A-153",
        line_items: [line("Uva blanca"), line("NARANJA NAVEL"), line("Pera conference")],
      }),
    });
    const body = await okBody(await POST(post([jpg("pagina2.jpg")])));
    expect(body.invoices).toHaveLength(1);
    expect(body.invoices[0]).toMatchObject({ duplicate: true, invoice_number: "A-153", lines: [] });
    expect(body.errors).toEqual([
      {
        file: "pagina2.jpg",
        code: "DUPLICATE_LINES_NOT_SAVED",
        message:
          "La factura nº A-153 ya estaba registrada y 2 líneas leídas no se han guardado: «Uva blanca», «Pera conference». Añádelas con «Añadir a mano».",
      },
    ]);
  });

  it("never pairs scanned values with the ids of an earlier scan, even when the counts match", async () => {
    setup({ rpc: storedDuplicate(["Naranja navel"]) });
    mockGemini({ "invoice#1": invoice({ invoice_number: "A-153", line_items: [line("Uva blanca", { crates_bought: 7 })] }) });
    const body = await okBody(await POST(post([jpg("pagina2.jpg")])));
    expect(body.invoices[0].lines).toEqual([]);
    expect(body.errors.map((e) => [e.code, e.message])).toEqual([
      ["DUPLICATE_LINES_NOT_SAVED", "La factura nº A-153 ya estaba registrada y 1 línea leída no se ha guardado: «Uva blanca». Añádela con «Añadir a mano»."],
    ]);
  });

  it("does not merge pages of unidentified suppliers by number, and leaves re-scan detection to the DB", async () => {
    const fake = setup();
    mockGemini({
      "invoice#1": invoice({ supplier_name: null, invoice_number: "125", line_items: [line("Naranja navel")] }),
      "invoice#2": invoice({ supplier_name: null, invoice_number: "125", line_items: [line("Uva blanca")] }),
    });
    const body = await okBody(await POST(post([jpg("ticket-a.jpg"), jpg("ticket-b.jpg")])));
    expect(body.invoices).toHaveLength(2); // two different growers' tickets, not two pages
    // Sent as read: ingest_parsed_invoice ignores the number on the placeholder supplier
    // (tests/sql/invoices.test.ts) but keeps it when the CIF resolves a real supplier.
    expect(fake.rpcCalls.map((c) => payloadOf(c).invoice_number)).toEqual(["125", "125"]);
    expect(fake.rpcCalls.map((c) => payloadOf(c).supplier_name)).toEqual(["Proveedor sin identificar", "Proveedor sin identificar"]);
    expect(body.invoices.map((i) => i.invoice_number)).toEqual(["125", "125"]); // still shown as read
    expect(body.invoices[0].lines[0].review_reasons).toContain("Proveedor no identificado en el documento.");
  });

  it("clamps over-long printed text to the RPC limits instead of losing the factura", async () => {
    const fake = setup();
    const longRaw = `NARANJA NAVEL ${"LOTE 2026-12-AB/CAL.3 ORIGEN VALENCIA GLOBALGAP 4049929 ".repeat(5)}`;
    const longNumber = `ALB-${"2026001234-".repeat(6)}`;
    expect(longRaw.length).toBeGreaterThan(200);
    expect(longNumber.length).toBeGreaterThan(60);
    mockGemini({
      "invoice#1": invoice({
        supplier_name: `Frutas y Verduras ${"Hermanos García ".repeat(10)}S.L.`,
        invoice_number: longNumber,
        line_items: [line("Naranja navel", { raw_product_name: longRaw, brand_on_invoice: "B".repeat(150) })],
      }),
    });
    const body = await okBody(await POST(post([jpg("a.jpg")])));
    expect(body.errors).toEqual([]);
    const payload = payloadOf(fake.rpcCalls[0]);
    expect(payload.supplier_name.length).toBeLessThanOrEqual(120);
    expect(payload.invoice_number?.length).toBe(60);
    expect(payload.lines[0].raw_product_name.length).toBeLessThanOrEqual(200);
    expect(payload.lines[0].raw_product_name.startsWith("NARANJA NAVEL LOTE")).toBe(true);
    expect(payload.lines[0].raw_product_name.endsWith(" ")).toBe(false);
    expect(String(payload.lines[0].brand_on_invoice).length).toBe(120);
  });

  it("maps RPC error codes into errors[] and fails with 500 when nothing was saved", async () => {
    setup({ rpc: () => ({ data: null, error: { message: "INVALID_PAYLOAD", code: "P0001" } }) });
    mockGemini({ "invoice#1": invoice({}) });
    const res = await POST(post([jpg("a.jpg")]));
    expect(res.status).toBe(500);
    const error = await errorBody(res);
    expect(error.code).toBe("INGEST_FAILED");
    expect(JSON.stringify(error.details)).toContain("INVALID_PAYLOAD");
  });

  it("reports an RPC result that does not match the contract for that invoice only", async () => {
    let n = 0;
    setup({ rpc: (call) => (n++ === 0 ? { data: { invoice_id: "nope" }, error: null } : ingestOk()(call)) });
    mockGemini({ "invoice#1": invoice({ invoice_number: "1" }), "invoice#2": invoice({ invoice_number: "2" }) });
    const body = await okBody(await POST(post([jpg("a.jpg"), jpg("b.jpg")])));
    expect(body.invoices).toHaveLength(1);
    expect(body.errors).toEqual([{ file: "a.jpg", code: "DB_UNAVAILABLE", message: "No se pudo acceder a la base de datos. Inténtalo de nuevo." }]);
  });

  it("503 DB_UNAVAILABLE when the existing product names cannot be read (never a silent empty hint)", async () => {
    const fake = createFakeSupabase({ query: () => ({ data: null, error: { message: "timeout" } }), rpc: ingestOk() });
    vi.mocked(getServiceClient).mockReturnValue(fake.client);
    mockGemini({ "invoice#1": invoice({}) });
    const res = await POST(post([jpg("a.jpg")]));
    expect(res.status).toBe(503);
    expect(await errorBody(res)).toEqual({ code: "DB_UNAVAILABLE", message: "No se pudo acceder a la base de datos. Inténtalo de nuevo." });
    expect(generateStructured).not.toHaveBeenCalled();
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it("answers 504 AI_TIMEOUT when every file timed out, and 503 when the transient AI failures differ", async () => {
    setup();
    mockGemini({ "invoice#1": new AiError("AI_TIMEOUT", "slow", true), "invoice#2": new AiError("AI_TIMEOUT", "slow", true) });
    const slow = await POST(post([jpg("a.jpg"), jpg("b.jpg")]));
    expect(slow.status).toBe(504);
    expect((await errorBody(slow)).code).toBe("AI_TIMEOUT");

    mockGemini({ "invoice#1": new AiError("AI_TIMEOUT", "slow", true), "invoice#2": new AiError("AI_RATE_LIMITED", "429", true) });
    const mixed = await POST(post([jpg("a.jpg"), jpg("b.jpg")]));
    expect(mixed.status).toBe(503);
    expect((await errorBody(mixed)).code).toBe("AI_UNAVAILABLE");
  });

  it("names repeated file names distinctly", async () => {
    setup();
    mockGemini({ "invoice#1": invoice({ invoice_number: "1" }), "invoice#2": invoice({ invoice_number: "1" }) });
    const body = await okBody(await POST(post([jpg("image.jpg"), jpg("image.jpg")])));
    expect(body.invoices[0].source_files).toEqual(["image.jpg", "image.jpg (2)"]);
  });

  describe("request validation and auth", () => {
    it("requires an owner session (real cookie check)", async () => {
      resetRequest();
      const res = await POST(post([jpg("a.jpg")]));
      expect(res.status).toBe(401);
      expect(await errorBody(res)).toEqual({ code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." });
      await asStaff(2);
      expect((await POST(post([jpg("a.jpg")]))).status).toBe(403);
      expect(generateStructured).not.toHaveBeenCalled();
    });

    it("rejects missing, non-file and too many files", async () => {
      setup();
      expect((await POST(post([]))).status).toBe(400);
      expect((await POST(post(["not a file"]))).status).toBe(400);
      const tooMany = await POST(post(Array.from({ length: UPLOAD_LIMITS.filesPerRequest + 1 }, (_, i) => jpg(`p${i}.jpg`))));
      expect(tooMany.status).toBe(400);
      expect(await errorBody(tooMany)).toEqual({ code: "VALIDATION_ERROR", message: "Máximo 8 archivos por envío." });
      expect(generateStructured).not.toHaveBeenCalled();
    });

    it("rejects non-multipart bodies", async () => {
      const res = await POST(new Request("http://localhost/api/ai/parse-invoices", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }));
      expect(res.status).toBe(400);
      expect((await errorBody(res)).code).toBe("INVALID_MULTIPART");
    });

    it("rejects bodies over the per-request cap (4 MB of files + multipart overhead) from Content-Length, before reading them", async () => {
      const oversized = (bytes: number) =>
        POST(
          new Request("http://localhost/api/ai/parse-invoices", {
            method: "POST",
            body: "x",
            headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(bytes) },
          }),
        );
      const res = await oversized(UPLOAD_LIMITS.bytesPerRequest + 256 * 1024 + 1);
      expect(res.status).toBe(413);
      expect(await errorBody(res)).toEqual({ code: "PAYLOAD_TOO_LARGE", message: "Demasiados datos en un envío (máximo 4 MB). Envía los PDF en otro envío." });
      expect((await oversized(UPLOAD_LIMITS.bytesPerRequest + 256 * 1024)).status).toBe(400); // at the cap: read (and here, not multipart)
    });

    it("returns 503 when Gemini is not configured", async () => {
      setup();
      vi.mocked(assertAiConfigured).mockImplementation(() => {
        throw new AiError("AI_NOT_CONFIGURED", "missing key");
      });
      const res = await POST(post([jpg("a.jpg")]));
      expect(res.status).toBe(503);
      expect((await errorBody(res)).code).toBe("AI_NOT_CONFIGURED");
    });
  });
});
