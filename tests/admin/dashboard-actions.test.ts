import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asOwner, asStaff, resetRequest } from "../support/session";
import { uuid } from "./fixtures";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  shops: { data: [] as unknown, error: null as { message: string } | null },
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
// Feature switches have their own tests (tests/features/): here everything is on.
vi.mock("@/lib/features/server", () => ({ requireFeature: vi.fn(async () => undefined) }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());

/** db.from("shops").select(...).order(...) resolves to mocks.shops. */
const shopsQuery = { select: () => shopsQuery, order: () => Promise.resolve(mocks.shops) };
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ rpc: mocks.rpc, from: () => shopsQuery }) }));

const { approveTransfer, rejectTransfer } = await import("@/app/admin/actions");

function resolution(transferId: string, overrides: Record<string, unknown> = {}) {
  return {
    transfer_id: transferId,
    status: "approved",
    from_shop_id: 3,
    to_shop_id: 1,
    product_id: uuid(),
    product_name: "Tomate Daniela",
    crates_requested: 2,
    grams_amount: 12000,
    already_resolved: false,
    from_remaining_grams: 5000,
    to_remaining_grams: 14000,
    ...overrides,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  resetRequest();
  await asOwner();
  mocks.shops = { data: [{ id: 1, name: "Delicias" }, { id: 2, name: "Actur" }, { id: 3, name: "Centro" }], error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("approveTransfer", () => {
  it("approves through the RPC and names the shops from the shops table", async () => {
    const id = uuid();
    mocks.rpc.mockResolvedValue({ data: resolution(id), error: null });
    const res = await approveTransfer({ transfer_id: id });
    expect(mocks.rpc).toHaveBeenCalledWith("approve_stock_transfer", { transfer_id: id });
    expect(res).toEqual({
      ok: true,
      data: {
        transfer_id: id,
        status: "approved",
        already_resolved: false,
        message: "Traspaso aprobado: 2 cajas de Tomate Daniela de Centro a Delicias. Inventarios de ambas tiendas actualizados.",
      },
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin");
  });

  it("falls back to the spec labels (and logs) when the shop names cannot be read", async () => {
    const id = uuid();
    mocks.rpc.mockResolvedValue({ data: resolution(id), error: null });
    mocks.shops = { data: null, error: { message: "timeout" } };
    const res = await approveTransfer({ transfer_id: id });
    expect(res).toMatchObject({ ok: true, data: { message: "Traspaso aprobado: 2 cajas de Tomate Daniela de Shop 3 a Shop 1. Inventarios de ambas tiendas actualizados." } });
    expect(JSON.parse(String(vi.mocked(console.warn).mock.calls[0][0]))).toMatchObject({ event: "shops.names_unavailable", source: "admin/approveTransfer" });
  });

  it("is idempotent for already approved transfers", async () => {
    const id = uuid();
    mocks.rpc.mockResolvedValue({ data: resolution(id, { already_resolved: true }), error: null });
    expect(await approveTransfer({ transfer_id: id })).toMatchObject({
      ok: true,
      data: { already_resolved: true, message: "Ese traspaso ya estaba aprobado (2 cajas de Tomate Daniela)." },
    });
  });

  it("maps TRANSFER_ALREADY_REJECTED", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "TRANSFER_ALREADY_REJECTED", code: "P0001" } });
    expect(await approveTransfer({ transfer_id: uuid() })).toEqual({ ok: false, error: { code: "TRANSFER_ALREADY_REJECTED", message: "Ese traspaso ya estaba rechazado." } });
  });

  it("validates the uuid", async () => {
    expect(await approveTransfer({ transfer_id: "x" })).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR", fieldErrors: { transfer_id: [expect.any(String)] } } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("requires an owner session (real cookie check)", async () => {
    resetRequest();
    expect(await approveTransfer({ transfer_id: uuid() })).toEqual({ ok: false, error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
    await asStaff(1);
    expect(await approveTransfer({ transfer_id: uuid() })).toEqual({ ok: false, error: { code: "FORBIDDEN", message: "Solo el encargado puede hacer esto." } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("rejectTransfer", () => {
  it("rejects through the RPC", async () => {
    const id = uuid();
    mocks.rpc.mockResolvedValue({ data: resolution(id, { status: "rejected", crates_requested: 1 }), error: null });
    const res = await rejectTransfer({ transfer_id: id });
    expect(mocks.rpc).toHaveBeenCalledWith("reject_stock_transfer", { transfer_id: id });
    expect(res).toEqual({ ok: true, data: { transfer_id: id, status: "rejected", already_resolved: false, message: "Traspaso rechazado: 1 caja de Tomate Daniela." } });
  });

  it("maps TRANSFER_ALREADY_APPROVED, and a malformed result to DB_UNAVAILABLE (logged)", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "TRANSFER_ALREADY_APPROVED", code: "P0001" } });
    expect(await rejectTransfer({ transfer_id: uuid() })).toEqual({ ok: false, error: { code: "TRANSFER_ALREADY_APPROVED", message: "Ese traspaso ya estaba aprobado." } });
    mocks.rpc.mockResolvedValue({ data: { status: "maybe" }, error: null });
    expect(await rejectTransfer({ transfer_id: uuid() })).toEqual({
      ok: false,
      error: { code: "DB_UNAVAILABLE", message: "No se pudo acceder a la base de datos. Inténtalo de nuevo." },
    });
    expect(JSON.parse(String(vi.mocked(console.error).mock.calls[0][0]))).toMatchObject({ event: "action.failed", action: "admin/rejectTransfer", code: "DB_UNAVAILABLE" });
  });
});
