import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { DbError } from "@/lib/supabase/read";
import { callRpc, isRpcErrorCode, RPC_ERROR_CODES, RPC_ERRORS, rpcAppError, type RpcErrorCode } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";

/**
 * RPC_ERROR_CODES must be exactly the codes the migrations raise
 * (`raise exception '<CODE>'`), so a new code cannot ship without a status and a
 * Spanish message, and a removed one does not linger in the table.
 */

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");

function raisedCodes(): string[] {
  const codes = new Set<string>();
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"))) {
    for (const match of readFileSync(join(MIGRATIONS_DIR, file), "utf8").matchAll(/raise exception '([A-Z_]+)'/g)) codes.add(match[1]);
  }
  return [...codes].sort();
}

/** A client whose rpc() answers `result` and records the call. */
function fakeClient(result: { data: unknown; error: { message: string; code?: string; details?: string } | null } | Error) {
  const calls: Array<{ fn: string; args: unknown }> = [];
  const client = {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      if (result instanceof Error) throw result;
      return result;
    },
  };
  // The fake implements only rpc(), the one method callRpc uses.
  return { client: client as unknown as ServiceClient, calls };
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected the call to fail");
}

describe("RPC error table", () => {
  it("lists exactly the codes the migrations raise", () => {
    expect([...RPC_ERROR_CODES].sort()).toEqual(raisedCodes());
    expect(Object.keys(RPC_ERRORS).sort()).toEqual([...RPC_ERROR_CODES].sort());
  });

  it("never answers 401 (the till reads 401 as an expired session) and words every message in Spanish", () => {
    for (const code of RPC_ERROR_CODES) {
      const entry = RPC_ERRORS[code];
      // 503 = "keep it and try again": only for an entry this database is too old to know.
      expect(code === "UNKNOWN_EVENT" ? [503] : [403, 404, 409, 422], code).toContain(entry.status);
      expect(entry.message.length, code).toBeGreaterThan(10);
      expect(entry.message, code).toMatch(/\.$/);
    }
  });

  it("narrows strings to the code union", () => {
    expect(isRpcErrorCode("SALE_TOO_OLD")).toBe(true);
    expect(isRpcErrorCode("JWT")).toBe(false);
    expect(isRpcErrorCode("NO_CRATES")).toBe(false); // never raised by any migration
  });
});

describe("callRpc", () => {
  it("returns the Zod-parsed result and passes the arguments through", async () => {
    const { client, calls } = fakeClient({ data: { sale_id: "x", total_amount: "4.68" }, error: null });
    const schema = z.object({ sale_id: z.string(), total_amount: z.coerce.number() });
    expect(await callRpc(client, "inventory_snapshot", {}, schema)).toEqual({ sale_id: "x", total_amount: 4.68 });
    expect(calls).toEqual([{ fn: "inventory_snapshot", args: {} }]);
  });

  it("hands a question on to the client, and no other error's detail", async () => {
    const details = '{"question": "over_stock", "data": {"product_name": "Tomate"}}';
    const asked = await failureOf(callRpc(fakeClient({ data: null, error: { message: "ANSWER_NEEDED", code: "P0001", details } }).client, "submit_till_event", { p_event: {} }, z.unknown()));
    expect(asked).toMatchObject({ status: 409, code: "ANSWER_NEEDED", details: { question: "over_stock", data: { product_name: "Tomate" } } });
    const refused = await failureOf(callRpc(fakeClient({ data: null, error: { message: "INVALID_PAYLOAD", code: "P0001", details: "p_grams…" } }).client, "submit_till_event", { p_event: {} }, z.unknown()));
    expect((refused as AppError).details).toBeUndefined();
    expect(rpcAppError("ANSWER_NEEDED", "not json").details).toBeUndefined();
  });

  it.each(RPC_ERROR_CODES.map((code) => [code] as const))("maps P0001 %s to its table status and message", async (code: RpcErrorCode) => {
    const { client } = fakeClient({ data: null, error: { message: code, code: "P0001" } });
    const err = await failureOf(callRpc(client, "inventory_snapshot", {}, z.unknown()));
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status: RPC_ERRORS[code].status, code, message: RPC_ERRORS[code].message });
    expect(rpcAppError(code)).toMatchObject({ status: RPC_ERRORS[code].status, code, message: RPC_ERRORS[code].message });
  });

  it.each([
    [
      "TRANSFER_EXCEEDS_STOCK",
      { shop: "Tienda 1", product: "Kiwi", available_grams: 5_000, requested_grams: 50_000, crate_grams: 5_000 },
      "Tienda 1 solo tiene 5 kg de Kiwi (1 caja) y se piden 50 kg (10 cajas).",
    ],
    ["CRATE_WEIGHT_INVALID", { product: "Mora", crate_grams: 1 }, "El peso por caja de Mora no puede ser 0,001 kg: una caja pesa entre 0,1 y 500 kg."],
  ] as const)("words %s with the figures the database sends", async (code, detail, message) => {
    const { client } = fakeClient({ data: null, error: { message: code, code: "P0001", details: JSON.stringify(detail) } });
    expect(await failureOf(callRpc(client, "inventory_snapshot", {}, z.unknown()))).toMatchObject({ status: 422, code, message, details: detail });
    const broken = fakeClient({ data: null, error: { message: code, code: "P0001", details: "not json" } });
    expect(await failureOf(callRpc(broken.client, "inventory_snapshot", {}, z.unknown()))).toMatchObject({ message: RPC_ERRORS[code].message });
  });

  it.each([
    ["23514", 422, "CHECK_VIOLATION", "Los datos no cumplen las reglas (por ejemplo, más cajas de las compradas)."],
    ["23503", 404, "NOT_FOUND", "La tienda, el producto o la línea ya no existe. Actualiza la pantalla."],
    ["23505", 409, "DUPLICATE", "Ese registro ya existe."],
    ["22P02", 422, "INVALID_PAYLOAD", RPC_ERRORS.INVALID_PAYLOAD.message],
    ["22003", 422, "OUT_OF_RANGE", "Algún número está fuera de rango."],
    ["PGRST202", 503, "NOT_DEPLOYED", "La base de datos no tiene esta función. Aplica las migraciones."],
  ])("maps SQLSTATE %s to %i %s", async (pgCode, status, code, message) => {
    const { client } = fakeClient({ data: null, error: { message: "raw postgres text", code: pgCode } });
    expect(await failureOf(callRpc(client, "inventory_snapshot", {}, z.unknown()))).toMatchObject({ status, code, message });
  });

  it("throws DbError for anything else: unknown codes, connection errors, timeouts and wrong shapes", async () => {
    const cases = [
      { data: null, error: { message: "JWT expired", code: "PGRST301" } },
      { data: null, error: { message: "BRAND_NEW_CODE", code: "P0001" } },
      { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } },
      { data: null, error: { message: "TypeError: fetch failed" } },
      { data: { unexpected: true }, error: null },
    ];
    for (const result of cases) {
      const { client } = fakeClient(result);
      const err = await failureOf(callRpc(client, "inventory_snapshot", {}, z.object({ max_ledger_id: z.number() })));
      expect(err, JSON.stringify(result)).toBeInstanceOf(DbError);
      expect(err).toMatchObject({ source: "rpc:inventory_snapshot" });
    }
  });

  it("keeps the SQLSTATE on the DbError for the logs", async () => {
    const { client } = fakeClient({ data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } });
    expect(await failureOf(callRpc(client, "inventory_snapshot", {}, z.unknown()))).toMatchObject({
      name: "DbError",
      code: "57014",
      message: "rpc:inventory_snapshot: canceling statement due to statement timeout",
    });
  });
});
