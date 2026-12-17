import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AuthError } from "@/lib/auth/auth-error";
import { ConfigError } from "@/lib/env";
import { AppError, describeError, ERROR_MESSAGES, ValidationError } from "@/lib/errors";
import { jsonOk, parseBody, route } from "@/lib/http";
import { log, zodSummary } from "@/lib/log";
import { DbError } from "@/lib/supabase/read";

function request(body?: string, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/x", { method: "POST", body, headers: { "content-type": "application/json", ...headers } });
}

const failingWith = (err: unknown) => route("test/route", async () => Promise.reject(err));

/** The JSON lines log.error wrote (console.error is spied in beforeEach). */
function loggedErrors(): unknown[] {
  return vi.mocked(console.error).mock.calls.map((call) => JSON.parse(String(call[0])));
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("route()", () => {
  it("passes successful responses through, marked Cache-Control: no-store", async () => {
    const res = await route("test/route", async () => jsonOk({ ok: true }, { status: 201 }))(request());
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("answers an AppError with its envelope and does not log expected failures", async () => {
    const res = await failingWith(new AppError(409, "SALE_ID_CONFLICT", "Este identificador de venta ya existe en otra tienda.", { sale_id: "x" }))(request());
    expect(res.status).toBe(409);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "SALE_ID_CONFLICT", message: "Este identificador de venta ya existe en otra tienda.", details: { sale_id: "x" } } });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("answers AuthError 401/403 like any AppError", async () => {
    const res = await failingWith(new AuthError(403, "FORBIDDEN", "Solo el encargado puede hacer esto."))(request());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "FORBIDDEN", message: "Solo el encargado puede hacer esto." } });
  });

  it.each([
    ["ConfigError", new ConfigError("[auth] missing"), 503, "NOT_CONFIGURED", ERROR_MESSAGES.notConfigured],
    ["DbError", new DbError("rpc:record_sale", { message: "boom", code: "57014" }), 503, "DB_UNAVAILABLE", ERROR_MESSAGES.dbUnavailable],
    ["TimeoutError", new DOMException("The operation was aborted due to timeout", "TimeoutError"), 503, "DB_UNAVAILABLE", ERROR_MESSAGES.dbUnavailable],
    ["a bug", new TypeError("x is undefined"), 500, "INTERNAL_ERROR", ERROR_MESSAGES.internal],
    ["a 5xx AppError", new AppError(502, "DELIVERY_FAILED", "No se pudo enviar el mensaje al encargado."), 502, "DELIVERY_FAILED", "No se pudo enviar el mensaje al encargado."],
  ])("maps %s and logs it once with the request id", async (_label, err, status, code, message) => {
    const res = await failingWith(err)(request(undefined, { "x-vercel-id": "fra1::abc-123" }));
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code, message } });
    expect(loggedErrors()).toEqual([
      {
        level: "error",
        event: "route.failed",
        route: "test/route",
        request_id: "fra1::abc-123",
        status,
        code,
        err: expect.objectContaining({ name: (err as Error).name }),
      },
    ]);
  });
});

describe("parseBody()", () => {
  const Schema = z.object({ shop_id: z.number().int(), note: z.string().max(3).optional() });

  it("returns the parsed body", async () => {
    expect(await parseBody(request(JSON.stringify({ shop_id: 1 })), Schema, "Venta no válida")).toEqual({ shop_id: 1 });
  });

  it("throws a 400 ValidationError with per-field messages for wrong or malformed bodies", async () => {
    await expect(parseBody(request(JSON.stringify({ shop_id: 1.5, note: "long" })), Schema, "Venta no válida")).rejects.toMatchObject({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Venta no válida",
      fieldErrors: { shop_id: [expect.any(String)], note: [expect.any(String)] },
    });
    await expect(parseBody(request("{not json"), Schema, "Venta no válida")).rejects.toBeInstanceOf(ValidationError);
  });

  it("a ValidationError reaches the client as details", async () => {
    const res = await route("test/route", async (req) => jsonOk(await parseBody(req, Schema, "Venta no válida")))(request("{}"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: "VALIDATION_ERROR", message: "Venta no válida", details: { shop_id: [expect.any(String)] } } });
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe("describeError()", () => {
  it("flags only server-side failures as unexpected", () => {
    expect(describeError(new AppError(404, "TRANSFER_NOT_FOUND", "x")).unexpected).toBe(false);
    expect(describeError(new AppError(503, "UNAVAILABLE", "x")).unexpected).toBe(true);
    expect(describeError(new DbError("shops", new Error("x"))).unexpected).toBe(true);
    expect(describeError("thrown string")).toEqual({ status: 500, code: "INTERNAL_ERROR", message: ERROR_MESSAGES.internal, unexpected: true });
  });
});

describe("log", () => {
  it("writes one JSON line with primitive fields, redacts secret-looking fields and drops stacks", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    log.warn("auth.check", { shop_id: 2, owner_pin: "1234", auth_token: "abc", ok: false, note: null }, new AppError(429, "LOCKED", "Demasiados intentos."));
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const line = String(warnSpy.mock.calls[0][0]);
    expect(JSON.parse(line)).toEqual({
      level: "warn",
      event: "auth.check",
      shop_id: 2,
      owner_pin: "[redacted]",
      auth_token: "[redacted]",
      ok: false,
      note: null,
      err: { name: "AppError", message: "Demasiados intentos.", code: "LOCKED" },
    });
    expect(line).not.toContain("1234");
    expect(line).not.toContain("at ");
  });

  it("zodSummary lists paths and codes, never the input values", () => {
    const result = z.object({ pin: z.string().regex(/^\d{4}$/) }).safeParse({ pin: "secret-value" });
    expect(result.success).toBe(false);
    if (!result.success) expect(zodSummary(result.error)).toBe("pin:invalid_format");
  });
});
