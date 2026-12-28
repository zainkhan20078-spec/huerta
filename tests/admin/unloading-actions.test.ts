import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfirmUnloadingInput, ManualItemInput } from "@/lib/contracts";
import { asOwner, asStaff, resetRequest } from "../support/session";
import { uuid } from "./fixtures";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  getServiceClient: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
// Feature switches have their own tests (tests/features/): here everything is on.
vi.mock("@/lib/features/server", () => ({ requireFeature: vi.fn(async () => undefined), featureOn: vi.fn(async () => true) }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/server")>()),
  getServiceClient: mocks.getServiceClient,
}));

const { changePrice, closeLeftovers, confirmUnloading, createManualItem, publishDrafts, undoUnloading } = await import("@/app/admin/unloading/actions");
const { ConfigError } = await import("@/lib/env");

const SUPABASE_URL = "https://abc123.supabase.co";
/** Real supabase-js storage client: getPublicUrl only builds strings (no network). */
const storage = createClient(SUPABASE_URL, "service-role-test-key").storage;

/** Chainable stub for db.from("invoice_lines").update(...).eq(...).eq(...).select("id") */
function updateChain(result: { data: Array<{ id: string }> | null; error: { message: string; code?: string } | null }) {
  const select = vi.fn().mockResolvedValue(result);
  const eq2 = vi.fn().mockReturnValue({ select });
  const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
  const update = vi.fn().mockReturnValue({ eq: eq1 });
  return { update, eq1, eq2, select };
}

beforeEach(async () => {
  vi.clearAllMocks();
  resetRequest();
  await asOwner();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
  mocks.getServiceClient.mockReturnValue({ rpc: mocks.rpc, from: mocks.from, storage });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function confirmInput(overrides: Partial<ConfirmUnloadingInput> = {}): ConfirmUnloadingInput {
  return {
    invoice_line_id: uuid(),
    shop_id: 2,
    confirmed_crates: 15,
    ai_detected_crates: 15,
    photo_url: "unloading-photos/2026-12-16/x.jpg",
    product_image_url: null,
    ...overrides,
  };
}

function unloadingResult(input: ConfirmUnloadingInput) {
  return {
    unloading_event_id: uuid(),
    invoice_line_id: input.invoice_line_id,
    shop_id: input.shop_id,
    crates_bought: 50,
    crates_unloaded: 15,
    remaining_unallocated_crates: 35,
    posted_to_ledger: false,
  };
}

describe("confirmUnloading", () => {
  it("rejects callers without an owner session before touching the database", async () => {
    resetRequest();
    const res = await confirmUnloading(confirmInput());
    expect(res).toEqual({ ok: false, error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
    expect(mocks.getServiceClient).not.toHaveBeenCalled();
  });

  it("validates the input with Zod", async () => {
    const res = await confirmUnloading(confirmInput({ invoice_line_id: "nope", confirmed_crates: 0 }));
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(res.error.fieldErrors ?? {})).toEqual(expect.arrayContaining(["invoice_line_id", "confirmed_crates"]));
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("records the event and revalidates the admin pages", async () => {
    const input = confirmInput({ ai_detected_crates: null, photo_url: null });
    mocks.rpc.mockResolvedValue({ data: unloadingResult(input), error: null });
    const res = await confirmUnloading(input);
    expect(mocks.rpc).toHaveBeenCalledWith("record_unloading_event", {
      p_invoice_line_id: input.invoice_line_id,
      p_shop_id: 2,
      p_confirmed_crates: 15,
    });
    expect(res).toMatchObject({ ok: true, data: { shop_id: 2, confirmed_crates: 15, remaining_unallocated_crates: 35, image_attached: false } });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/unloading");
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("passes the AI count and photo path when present", async () => {
    const input = confirmInput();
    mocks.rpc.mockResolvedValue({ data: unloadingResult(input), error: null });
    await confirmUnloading(input);
    expect(mocks.rpc).toHaveBeenCalledWith("record_unloading_event", expect.objectContaining({ p_ai_detected_crates: 15, p_photo_url: "unloading-photos/2026-12-16/x.jpg" }));
  });

  it("maps CRATES_EXCEED_REMAINING to a Spanish message", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "CRATES_EXCEED_REMAINING", code: "P0001" } });
    const res = await confirmUnloading(confirmInput());
    expect(res).toEqual({ ok: false, error: { code: "CRATES_EXCEED_REMAINING", message: expect.stringMatching(/No quedan tantas cajas/) } });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("maps raw check violations, and treats codes no migration raises as a database failure", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'new row violates check constraint "x"', code: "23514" } });
    expect(await confirmUnloading(confirmInput())).toEqual({
      ok: false,
      error: { code: "CHECK_VIOLATION", message: "Los datos no cumplen las reglas (por ejemplo, más cajas de las compradas)." },
    });
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "SOMETHING_NEW", code: "P0001" } });
    expect(await confirmUnloading(confirmInput())).toEqual({ ok: false, error: { code: "DB_UNAVAILABLE", message: "No se pudo acceder a la base de datos. Inténtalo de nuevo." } });
  });

  it("refuses an RPC result that does not match the contract", async () => {
    mocks.rpc.mockResolvedValue({ data: { unloading_event_id: "x" }, error: null });
    expect(await confirmUnloading(confirmInput())).toMatchObject({ ok: false, error: { code: "DB_UNAVAILABLE" } });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("persists the confirmed crop on the draft line the owner chose (after recording the event)", async () => {
    const image = `${SUPABASE_URL}/storage/v1/object/public/product-images/products/unassigned/abc.webp`;
    const input = confirmInput({ product_image_url: image });
    mocks.rpc.mockResolvedValue({ data: unloadingResult(input), error: null });
    const chain = updateChain({ data: [{ id: input.invoice_line_id }], error: null });
    mocks.from.mockReturnValue({ update: chain.update });

    const res = await confirmUnloading(input);
    expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.from.mock.invocationCallOrder[0]);
    expect(mocks.from).toHaveBeenCalledWith("invoice_lines");
    expect(chain.update).toHaveBeenCalledWith({ proposed_image_url: image });
    expect(chain.eq1).toHaveBeenCalledWith("id", input.invoice_line_id);
    expect(chain.eq2).toHaveBeenCalledWith("status", "draft");
    expect(chain.select).toHaveBeenCalledWith("id");
    expect(res).toMatchObject({ ok: true, data: { image_attached: true } });
  });

  it("stores the canonical public URL when the client sends the storage ref", async () => {
    const input = confirmInput({ product_image_url: "product-images/products/p1/abc.webp" });
    mocks.rpc.mockResolvedValue({ data: unloadingResult(input), error: null });
    const chain = updateChain({ data: [{ id: input.invoice_line_id }], error: null });
    mocks.from.mockReturnValue({ update: chain.update });

    await confirmUnloading(input);
    expect(chain.update).toHaveBeenCalledWith({ proposed_image_url: `${SUPABASE_URL}/storage/v1/object/public/product-images/products/p1/abc.webp` });
  });

  it("records an unloading on a published line without touching its image", async () => {
    const input = confirmInput({ product_image_url: `${SUPABASE_URL}/storage/v1/object/public/product-images/products/p1/abc.webp` });
    mocks.rpc.mockResolvedValue({ data: { ...unloadingResult(input), posted_to_ledger: true }, error: null });
    // The status = 'draft' filter matches no row on a published line.
    mocks.from.mockReturnValue({ update: updateChain({ data: [], error: null }).update });

    expect(await confirmUnloading(input)).toMatchObject({ ok: true, data: { posted_to_ledger: true, image_attached: false } });
  });

  it("ignores product images that are not objects of our bucket but still records the unloading", async () => {
    const foreign = [
      "https://evil.example.com/storage/v1/object/public/product-images/x.webp",
      `${SUPABASE_URL}/storage/v1/object/public/unloading-photos/x.jpg`,
      `${SUPABASE_URL}/storage/v1/object/public/product-images/../unloading-photos/x.jpg`,
      `${SUPABASE_URL}/storage/v1/object/public/product-images/x.webp?download=1`,
    ];
    for (const url of foreign) {
      const input = confirmInput({ product_image_url: url });
      mocks.rpc.mockResolvedValue({ data: unloadingResult(input), error: null });
      expect(await confirmUnloading(input), url).toMatchObject({ ok: true, data: { image_attached: false } });
    }
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("does not fail the unloading when attaching the image fails", async () => {
    const input = confirmInput({ product_image_url: `${SUPABASE_URL}/storage/v1/object/public/product-images/a.webp` });
    mocks.rpc.mockResolvedValue({ data: unloadingResult(input), error: null });
    mocks.from.mockReturnValue({ update: updateChain({ data: null, error: { message: "boom", code: "XX000" } }).update });
    expect(await confirmUnloading(input)).toMatchObject({ ok: true, data: { image_attached: false } });
  });

  it("does not attach the image when the unloading itself fails", async () => {
    const input = confirmInput({ product_image_url: `${SUPABASE_URL}/storage/v1/object/public/product-images/a.webp` });
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "CRATES_EXCEED_REMAINING", code: "P0001" } });
    expect(await confirmUnloading(input)).toMatchObject({ ok: false, error: { code: "CRATES_EXCEED_REMAINING" } });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("reports missing configuration without throwing", async () => {
    mocks.getServiceClient.mockImplementation(() => {
      throw new ConfigError("[supabase-service] missing");
    });
    expect(await confirmUnloading(confirmInput())).toEqual({ ok: false, error: { code: "NOT_CONFIGURED", message: "Servicio no configurado. Revisa las variables de entorno." } });
  });

  it("turns unexpected exceptions into INTERNAL_ERROR", async () => {
    mocks.rpc.mockRejectedValue(new TypeError("fetch failed"));
    expect(await confirmUnloading(confirmInput())).toEqual({ ok: false, error: { code: "INTERNAL_ERROR", message: "Error interno. Inténtalo de nuevo." } });
  });
});

describe("undoUnloading", () => {
  it("deletes an unposted event", async () => {
    const lineId = uuid();
    const eventId = uuid();
    mocks.rpc.mockResolvedValue({ data: { deleted: true, invoice_line_id: lineId, crates_unloaded: 3 }, error: null });
    const res = await undoUnloading({ unloading_event_id: eventId });
    expect(mocks.rpc).toHaveBeenCalledWith("delete_unloading_event", { p_event_id: eventId });
    expect(res).toEqual({ ok: true, data: { invoice_line_id: lineId, crates_unloaded: 3 } });
    expect(mocks.revalidatePath).toHaveBeenCalled();
  });

  it("maps UNLOADING_ALREADY_POSTED", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "UNLOADING_ALREADY_POSTED", code: "P0001" } });
    expect(await undoUnloading({ unloading_event_id: uuid() })).toEqual({
      ok: false,
      error: { code: "UNLOADING_ALREADY_POSTED", message: "Esa descarga ya está en el stock y no se puede deshacer." },
    });
  });

  it("answers UNLOADING_EVENT_NOT_FOUND when nothing was deleted", async () => {
    mocks.rpc.mockResolvedValue({ data: { deleted: false, invoice_line_id: uuid(), crates_unloaded: 0 }, error: null });
    expect(await undoUnloading({ unloading_event_id: uuid() })).toEqual({
      ok: false,
      error: { code: "UNLOADING_EVENT_NOT_FOUND", message: "Esa descarga ya no existe. Actualiza la pantalla." },
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("validates the id", async () => {
    expect(await undoUnloading({ unloading_event_id: "123" })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("publishDrafts", () => {
  const item = (overrides: Record<string, unknown> = {}) => ({ invoice_line_id: uuid(), markup_percent: 35, final_retail_price_per_kg: 2.7, is_promo: false, ...overrides });

  it("re-validates prices and rejects duplicates", async () => {
    const dup = item();
    expect(await publishDrafts({ items: [dup, { ...dup }] })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(await publishDrafts({ items: [item({ final_retail_price_per_kg: 2.999 })] })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(await publishDrafts({ items: [item({ markup_percent: 1000 })] })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(await publishDrafts({ items: [] })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("publishes and reports skipped lines in Spanish", async () => {
    const a = item();
    const b = item({ is_promo: true });
    const productId = uuid();
    mocks.rpc.mockResolvedValue({
      data: {
        published: [{ invoice_line_id: a.invoice_line_id, product_id: productId, ledger_rows: 2, grams_posted: 30000 }],
        skipped: [{ invoice_line_id: b.invoice_line_id, reason: "ALREADY_PUBLISHED" }],
      },
      error: null,
    });
    const res = await publishDrafts({ items: [a, b] });
    expect(mocks.rpc).toHaveBeenCalledWith("publish_invoice_lines", { p_items: [a, b] });
    expect(res).toEqual({
      ok: true,
      data: {
        published: [{ invoice_line_id: a.invoice_line_id, product_id: productId, grams_posted: 30000 }],
        skipped: [{ invoice_line_id: b.invoice_line_id, reason: "ALREADY_PUBLISHED", message: "ya estaba publicada" }],
      },
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/unloading");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin");
  });

  it("names a line that no longer exists, and refuses skip reasons the SQL never emits", async () => {
    const gone = item();
    mocks.rpc.mockResolvedValue({ data: { published: [], skipped: [{ invoice_line_id: gone.invoice_line_id, reason: "NOT_FOUND" }] }, error: null });
    expect(await publishDrafts({ items: [gone] })).toEqual({
      ok: true,
      data: { published: [], skipped: [{ invoice_line_id: gone.invoice_line_id, reason: "NOT_FOUND", message: "ya no existe" }] },
    });
    mocks.rpc.mockResolvedValue({ data: { published: [], skipped: [{ invoice_line_id: gone.invoice_line_id, reason: "not_draft" }] }, error: null });
    expect(await publishDrafts({ items: [gone] })).toMatchObject({ ok: false, error: { code: "DB_UNAVAILABLE" } });
  });

  it("maps database errors", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "Could not find the function", code: "PGRST202" } });
    expect(await publishDrafts({ items: [item()] })).toEqual({ ok: false, error: { code: "NOT_DEPLOYED", message: "La base de datos no tiene esta función. Aplica las migraciones." } });
  });
});

describe("createManualItem", () => {
  const request_id = uuid();
  const item_: ManualItemInput = {
    product_name: "Uva Blanca",
    category_bracket: "Fruta",
    cost_per_kg: 2.4,
    total_weight_kg: 50.5,
    crate_weight_kg: null,
    crates_by_shop: { "1": 2, "2": 0, "3": 3 },
    markup_percent: 35,
    final_retail_price_per_kg: 3.24,
    is_promo: true,
    supplier_name: null,
  };
  const input = { ...item_, request_id };

  it("sends grams to create_manual_item_once with the request id, so a retry adds nothing", async () => {
    const ids = { invoice_id: uuid(), invoice_line_id: uuid(), product_id: uuid() };
    mocks.rpc.mockResolvedValue({ data: ids, error: null });
    const res = await createManualItem(input);
    expect(mocks.rpc).toHaveBeenCalledWith("create_manual_item_once", {
      p_request_id: request_id,
      p_payload: expect.objectContaining({ total_weight_grams: 50_500, crates_by_shop: { "1": 2, "2": 0, "3": 3 }, is_promo: true }),
    });
    expect(res).toEqual({ ok: true, data: { invoice_line_id: ids.invoice_line_id, product_id: ids.product_id } });
  });

  it("rejects an item without crates", async () => {
    const res = await createManualItem({ ...input, crates_by_shop: { "1": 0, "2": 0, "3": 0 } });
    expect(res).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR", fieldErrors: { crates_by_shop: ["Asigna al menos 1 caja a una tienda."] } } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses a request without an id", async () => {
    expect(await createManualItem({ ...input, request_id: "" })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("forbids staff sessions", async () => {
    await asStaff(2);
    expect(await createManualItem(input)).toEqual({ ok: false, error: { code: "FORBIDDEN", message: "Solo el encargado puede hacer esto." } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("changePrice and closeLeftovers (CDN)", () => {
  it("sends one price and nothing else", async () => {
    mocks.rpc.mockResolvedValue({ data: {}, error: null });
    const id = uuid();
    await expect(changePrice({ product_id: id, price_per_kg: 2.39 })).resolves.toMatchObject({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("set_product_price", { p_product_id: id, p_price: { price_per_kg: 2.39 } });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it.each([0, 1000, 2.395])("refuses a price of %s", async (price_per_kg) => {
    await expect(changePrice({ product_id: uuid(), price_per_kg })).resolves.toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("answers 404 when no line had crates left", async () => {
    mocks.rpc.mockResolvedValue({ data: 0, error: null });
    await expect(closeLeftovers({ invoice_line_ids: [uuid()], reason: "not_arrived" })).resolves.toMatchObject({ ok: false });
  });
});
