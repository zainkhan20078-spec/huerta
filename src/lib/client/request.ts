import type { z } from "zod";
import { ApiErrorBodySchema, type ActionResult } from "@/lib/contracts";

/**
 * The one browser -> route handler request. Every client call to /api/* goes through
 * requestJson, in the same stages:
 *   fetch with a deadline -> read JSON -> Zod-parse the success body
 *   -> else the { error } envelope -> else an HTTP_<status> fallback.
 * It never throws: every failure becomes `{ ok: false, code, message }` with a Spanish
 * message that can be shown as is.
 */

/** A failed request or mutation, ready for <ErrorNotice error={…}>. */
export interface RequestError {
  code: string;
  message: string;
}

/** `status` is null when no HTTP answer arrived (TIMEOUT, NETWORK). `details`: the envelope's error.details. */
export type ApiResult<T> = { ok: true; data: T } | ({ ok: false; status: number | null; details?: unknown } & RequestError);

/** Codes requestJson itself produces (the server's envelope codes pass through unchanged). */
export type RequestFailureCode = "TIMEOUT" | "NETWORK" | "INVALID_RESPONSE";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

type RequestBody = { json?: undefined; form?: undefined } | { json: unknown; form?: undefined } | { form: FormData; json?: undefined };

export type RequestOptions<S extends z.ZodType> = RequestBody & {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** Schema of the success body. */
  schema: S;
  /** Browsers apply no default timeout: on a half-open connection a request can hang for minutes. */
  timeoutMs: number;
  /** Replace the generic Spanish text of a client-side failure, e.g. a TIMEOUT that is safe to retry. */
  messages?: Partial<Record<RequestFailureCode, string>>;
  /** Injected in tests. */
  fetchImpl?: FetchLike;
};

const DEFAULT_MESSAGES: Record<RequestFailureCode, string> = {
  TIMEOUT: "La red no responde. Inténtalo de nuevo.",
  NETWORK: "Sin conexión. Inténtalo de nuevo cuando vuelva la red.",
  INVALID_RESPONSE: "Respuesta no válida del servidor. Inténtalo de nuevo.",
};

/** A non-envelope error answer (proxy, platform or crash page). 401/403 keep the session codes so the PIN link still shows. */
function statusError(status: number): RequestError {
  if (status === 401) return { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." };
  if (status === 403) return { code: "FORBIDDEN", message: "No tienes permiso para hacer esto. Introduce el PIN correcto." };
  return { code: `HTTP_${status}`, message: `El servidor ha devuelto un error (${status}). Inténtalo de nuevo.` };
}

function requestInit(options: RequestOptions<z.ZodType>, signal: AbortSignal): RequestInit {
  const init: RequestInit = { method: options.method, credentials: "same-origin", cache: "no-store", signal };
  if (options.form !== undefined) return { ...init, body: options.form };
  if (options.json !== undefined) return { ...init, headers: { "content-type": "application/json" }, body: JSON.stringify(options.json) };
  return init;
}

export async function requestJson<S extends z.ZodType>(url: string, options: RequestOptions<S>): Promise<ApiResult<z.infer<S>>> {
  const fail = (status: number | null, code: RequestFailureCode): ApiResult<never> => ({
    ok: false,
    status,
    code,
    message: options.messages?.[code] ?? DEFAULT_MESSAGES[code],
  });
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  // One deadline for the whole exchange: it also aborts a body that stalls half-way.
  const signal = AbortSignal.timeout(options.timeoutMs);

  let res: Response;
  try {
    res = await fetchImpl(url, requestInit(options, signal));
  } catch {
    return fail(null, signal.aborted ? "TIMEOUT" : "NETWORK");
  }
  const body: unknown = await res.json().catch(() => null);
  if (signal.aborted) return fail(null, "TIMEOUT");

  if (res.ok) {
    const parsed = options.schema.safeParse(body);
    return parsed.success ? { ok: true, data: parsed.data } : fail(res.status, "INVALID_RESPONSE");
  }
  const envelope = ApiErrorBodySchema.safeParse(body);
  if (!envelope.success) return { ok: false, status: res.status, ...statusError(res.status) };
  const { code, message, details } = envelope.data.error;
  return details === undefined ? { ok: false, status: res.status, code, message } : { ok: false, status: res.status, code, message, details };
}

/** The session expired or this PIN may not do it: the fix is the PIN screen, not a retry. */
export function isSessionError(error: { code: string }): boolean {
  return error.code === "UNAUTHENTICATED" || error.code === "FORBIDDEN";
}

/** What useMutation returns: success data, or one error shape for server actions and route handlers alike. */
export type Outcome<T> = { ok: true; data: T } | { ok: false; error: RequestError };

/** Normalises a server action's ActionResult and a route handler's ApiResult to one Outcome. */
export function toOutcome<T>(result: ActionResult<T> | ApiResult<T>): Outcome<T> {
  if (result.ok) return { ok: true, data: result.data };
  if ("error" in result) return { ok: false, error: { code: result.error.code, message: result.error.message } };
  return { ok: false, error: { code: result.code, message: result.message } };
}
