import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isSessionError, requestJson, toOutcome, type FetchLike } from "@/lib/client/request";

const ItemSchema = z.object({ id: z.string(), crates: z.number().int() });

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A fetch that records its calls and answers with `answer`. */
function fakeFetch(answer: (input: string, init: RequestInit) => Promise<Response>) {
  const calls: Array<{ input: string; init: RequestInit }> = [];
  const fetchImpl: FetchLike = (input, init) => {
    calls.push({ input, init });
    return answer(input, init);
  };
  return { fetchImpl, calls };
}

/** Never answers; rejects with the signal's reason once the deadline aborts it (like a real fetch). */
const hangingFetch: FetchLike = (_input, init) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });

describe("requestJson", () => {
  it("sends JSON with a deadline and returns the Zod-parsed body", async () => {
    const { fetchImpl, calls } = fakeFetch(async () => jsonResponse({ id: "a", crates: 3, extra: true }));
    const result = await requestJson("/api/pos/transfers", { method: "POST", json: { crates: 3 }, schema: ItemSchema, timeoutMs: 1_000, fetchImpl });

    expect(result).toEqual({ ok: true, data: { id: "a", crates: 3 } });
    expect(calls).toHaveLength(1);
    const { init } = calls[0];
    expect(calls[0].input).toBe("/api/pos/transfers");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"crates":3}');
    expect(init.headers).toEqual({ "content-type": "application/json" });
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("sends FormData as is (the browser sets the multipart boundary) and GET without a body", async () => {
    const form = new FormData();
    form.append("photo", new Blob(["x"]), "x.jpg");
    const { fetchImpl, calls } = fakeFetch(async () => jsonResponse({ id: "a", crates: 1 }));
    await requestJson("/api/ai/analyze-crate-photo", { method: "POST", form, schema: ItemSchema, timeoutMs: 1_000, fetchImpl });
    await requestJson("/api/pos/inventory", { method: "GET", schema: ItemSchema, timeoutMs: 1_000, fetchImpl });

    expect(calls[0].init.body).toBe(form);
    expect(calls[0].init.headers).toBeUndefined();
    expect(calls[1].init.method).toBe("GET");
    expect(calls[1].init.body).toBeUndefined();
  });

  it("turns a rejected fetch into NETWORK with no status", async () => {
    const { fetchImpl } = fakeFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    const result = await requestJson("/x", { method: "GET", schema: ItemSchema, timeoutMs: 1_000, fetchImpl });
    expect(result).toEqual({ ok: false, status: null, code: "NETWORK", message: "Sin conexión. Inténtalo de nuevo cuando vuelva la red." });
  });

  // AbortSignal.timeout runs on Node's own timers (fake timers cannot drive it), so a real 20 ms deadline.
  it("turns the deadline into TIMEOUT, with the caller's own message when given", async () => {
    const result = await requestJson("/x", {
      method: "POST",
      json: {},
      schema: ItemSchema,
      timeoutMs: 20,
      fetchImpl: hangingFetch,
      messages: { TIMEOUT: "La red no responde: si ya se envió, no se duplicará." },
    });
    expect(result).toEqual({ ok: false, status: null, code: "TIMEOUT", message: "La red no responde: si ya se envió, no se duplicará." });
  });

  it("also times out when the answer starts but its body stalls", async () => {
    const stalledBody: FetchLike = (_input, init) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"id":'));
              init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
            },
          }),
          { status: 200 },
        ),
      );
    const result = await requestJson("/x", { method: "GET", schema: ItemSchema, timeoutMs: 20, fetchImpl: stalledBody });
    expect(result).toEqual({ ok: false, status: null, code: "TIMEOUT", message: "La red no responde. Inténtalo de nuevo." });
  });

  it("reports a 2xx body that fails the schema as INVALID_RESPONSE", async () => {
    const { fetchImpl } = fakeFetch(async () => jsonResponse({ id: 7 }));
    const result = await requestJson("/x", { method: "GET", schema: ItemSchema, timeoutMs: 1_000, fetchImpl });
    expect(result).toEqual({ ok: false, status: 200, code: "INVALID_RESPONSE", message: "Respuesta no válida del servidor. Inténtalo de nuevo." });
  });

  it("passes the server's error envelope through, details included", async () => {
    const details = { errors: [{ file: "a.pdf", reason: "ilegible" }] };
    const { fetchImpl } = fakeFetch(async () => jsonResponse({ error: { code: "NO_READABLE_INVOICES", message: "Ninguna factura se ha podido leer.", details } }, 422));
    const withDetails = await requestJson("/x", { method: "POST", json: {}, schema: ItemSchema, timeoutMs: 1_000, fetchImpl });
    expect(withDetails).toEqual({ ok: false, status: 422, code: "NO_READABLE_INVOICES", message: "Ninguna factura se ha podido leer.", details });

    const plainEnvelope = fakeFetch(async () => jsonResponse({ error: { code: "SHOP_NOT_FOUND", message: "Tienda no encontrada." } }, 404));
    const withoutDetails = await requestJson("/x", { method: "POST", json: {}, schema: ItemSchema, timeoutMs: 1_000, fetchImpl: plainEnvelope.fetchImpl });
    expect(withoutDetails).toStrictEqual({ ok: false, status: 404, code: "SHOP_NOT_FOUND", message: "Tienda no encontrada." });
  });

  it("falls back to HTTP_<status> for a non-envelope error, keeping 401/403 as session errors", async () => {
    const html = (status: number) => fakeFetch(async () => new Response("<html>Bad Gateway</html>", { status })).fetchImpl;
    const opts = { method: "GET" as const, schema: ItemSchema, timeoutMs: 1_000 };

    expect(await requestJson("/x", { ...opts, fetchImpl: html(502) })).toEqual({
      ok: false,
      status: 502,
      code: "HTTP_502",
      message: "El servidor ha devuelto un error (502). Inténtalo de nuevo.",
    });
    expect(await requestJson("/x", { ...opts, fetchImpl: html(401) })).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED" });
    expect(await requestJson("/x", { ...opts, fetchImpl: html(403) })).toMatchObject({ ok: false, status: 403, code: "FORBIDDEN" });
  });
});

describe("isSessionError", () => {
  it("is true only for the codes the PIN screen fixes", () => {
    expect(isSessionError({ code: "UNAUTHENTICATED" })).toBe(true);
    expect(isSessionError({ code: "FORBIDDEN" })).toBe(true);
    expect(isSessionError({ code: "HTTP_401" })).toBe(false);
    expect(isSessionError({ code: "TIMEOUT" })).toBe(false);
  });
});

describe("toOutcome", () => {
  it("gives server actions and route handlers one error shape", () => {
    expect(toOutcome({ ok: true, data: 5 })).toEqual({ ok: true, data: 5 });
    expect(toOutcome({ ok: false, error: { code: "VALIDATION_ERROR", message: "Revisa los campos.", fieldErrors: { name: ["Obligatorio"] } } })).toEqual({
      ok: false,
      error: { code: "VALIDATION_ERROR", message: "Revisa los campos." },
    });
    expect(toOutcome({ ok: false, status: null, code: "TIMEOUT", message: "La red no responde." })).toEqual({
      ok: false,
      error: { code: "TIMEOUT", message: "La red no responde." },
    });
  });
});
