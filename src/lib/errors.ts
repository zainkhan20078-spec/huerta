import type { z } from "zod";
import { ConfigError } from "./env";
import { DbError } from "./supabase/read";

/**
 * The one error vocabulary of the server.
 *
 * - Throw AppError for every EXPECTED failure (bad input, missing row, business rule):
 *   it carries the HTTP status, a machine code and the Spanish message the user sees.
 * - Anything else that escapes (ConfigError, DbError, timeouts, bugs) is UNEXPECTED.
 * - describeError() turns any thrown value into the { status, code, message } that
 *   route() (src/lib/http.ts) and action() (src/lib/actions.ts) answer with. It is the
 *   only place where unexpected failures get their user-facing text.
 */

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** User-facing, in Spanish. */
    message: string,
    /** JSON-safe extra data for the client (sent as error.details). */
    readonly details?: unknown,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AppError";
  }
}

export type FieldErrors = Record<string, string[]>;

/** 400 VALIDATION_ERROR with per-field messages ("items.0.grams_sold" -> ["…"]). */
export class ValidationError extends AppError {
  constructor(
    message: string,
    readonly fieldErrors: FieldErrors,
  ) {
    super(400, "VALIDATION_ERROR", message, fieldErrors);
    this.name = "ValidationError";
  }
}

export const ERROR_MESSAGES = {
  invalidInput: "Datos no válidos. Revisa los campos.",
  notConfigured: "Servicio no configurado. Revisa las variables de entorno.",
  dbUnavailable: "No se pudo acceder a la base de datos. Inténtalo de nuevo.",
  internal: "Error interno. Inténtalo de nuevo.",
} as const;

function fieldErrorsOf(error: z.ZodError): FieldErrors {
  const fieldErrors: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join(".") || "_";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return fieldErrors;
}

/** Zod-parses untrusted input; throws ValidationError (400) with `message` when it does not match. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown, message: string = ERROR_MESSAGES.invalidInput): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ValidationError(message, fieldErrorsOf(parsed.error));
  return parsed.data;
}

export interface ErrorDescription {
  status: number;
  code: string;
  message: string;
  details?: unknown;
  fieldErrors?: FieldErrors;
  /** true when a human should look at it: route() and action() log these once. */
  unexpected: boolean;
}

function isTimeoutOrAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

export function describeError(err: unknown): ErrorDescription {
  if (err instanceof ValidationError) {
    return { status: err.status, code: err.code, message: err.message, details: err.fieldErrors, fieldErrors: err.fieldErrors, unexpected: false };
  }
  if (err instanceof AppError) {
    const base = { status: err.status, code: err.code, message: err.message, unexpected: err.status >= 500 };
    return err.details === undefined ? base : { ...base, details: err.details };
  }
  if (err instanceof ConfigError) {
    return { status: 503, code: "NOT_CONFIGURED", message: ERROR_MESSAGES.notConfigured, unexpected: true };
  }
  // Public demo only: too many visitors at once (src/lib/public-demo/engine.ts).
  if (process.env.PUBLIC_DEMO === "1" && err instanceof DbError && err.code === "DEMO_BUSY") {
    return { status: 503, code: "DEMO_BUSY", message: "La demo está muy ocupada en este momento. Espera un poco y vuelve a intentarlo.", unexpected: false };
  }
  if (err instanceof DbError || isTimeoutOrAbort(err)) {
    return { status: 503, code: "DB_UNAVAILABLE", message: ERROR_MESSAGES.dbUnavailable, unexpected: true };
  }
  return { status: 500, code: "INTERNAL_ERROR", message: ERROR_MESSAGES.internal, unexpected: true };
}
