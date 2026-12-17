import { NextResponse } from "next/server";
import type { z } from "zod";
import type { ApiErrorBody } from "./contracts";
import { describeError, parseInput } from "./errors";
import { log } from "./log";

/**
 * Route handler rhythm (every src/app/api/** route):
 *
 *   export const POST = route("pos/sales", async (request) => {
 *     const session = await requireSession();                                     // 1 authenticate
 *     const sale = await parseBody(request, RecordSaleRequestSchema, "Venta no válida"); // 2 parse
 *     assertShopAccess(session, sale.shop_id);                                     // 3 authorize
 *     const result = await callRpc(getServiceClient(), "record_sale", {...}, Schema); // 4 call
 *     return jsonOk(result);                                                       // 5 respond
 *   });
 *
 * Expected failures are thrown as AppError; route() turns every throw into the JSON error
 * envelope, logs unexpected ones once, and marks every response Cache-Control: no-store.
 */

/** Typed JSON success response. */
export function jsonOk<T>(data: T, init?: ResponseInit): NextResponse<T> {
  return NextResponse.json(data, init);
}

/** Error envelope { error: { code, message, details? } }. Messages are user-facing (Spanish). */
export function jsonError(status: number, code: string, message: string, details?: unknown): NextResponse<ApiErrorBody> {
  const body: ApiErrorBody = { error: details === undefined ? { code, message } : { code, message, details } };
  return NextResponse.json(body, { status });
}

/** API answers are per-user and per-moment: never cache them. */
export function withNoStore<R extends Response>(response: R): R {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** Vercel's id of this request, to tie a log line to the platform's request log. */
export function requestId(headers: Headers): string | null {
  return headers.get("x-vercel-id");
}

export function route(source: string, handler: (request: Request) => Promise<Response>): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return withNoStore(await handler(request));
    } catch (err) {
      const failure = describeError(err);
      if (failure.unexpected) {
        log.error("route.failed", { route: source, request_id: requestId(request.headers), status: failure.status, code: failure.code }, err);
      }
      return withNoStore(jsonError(failure.status, failure.code, failure.message, failure.details));
    }
  };
}

/** Reads a JSON body; undefined when it is missing or malformed (the schema then rejects it). */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** JSON body parsed with `schema`; throws ValidationError (400 VALIDATION_ERROR, `message`) otherwise. */
export async function parseBody<S extends z.ZodType>(request: Request, schema: S, message: string): Promise<z.output<S>> {
  return parseInput(schema, await readJson(request), message);
}
