/**
 * PostgREST-shaped errors: HTTP status + JSON body `{ code, message, details, hint }`.
 * `message` of a Postgres error is the raw Postgres message, so an RPC that does
 * `raise exception 'CRATES_EXCEED_REMAINING'` surfaces as error.message === 'CRATES_EXCEED_REMAINING'.
 */

export interface PgrstErrorBody {
  code: string;
  message: string;
  details: unknown;
  hint: string | null;
}

export class PgrstError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: unknown = null,
    readonly hint: string | null = null,
  ) {
    super(message);
    this.name = "PgrstError";
  }

  body(): PgrstErrorBody {
    return { code: this.code, message: this.message, details: this.details, hint: this.hint };
  }
}

/** Query-string / body grammar errors (PGRST100-style). */
export function parseError(message: string, details: string | null = null): PgrstError {
  return new PgrstError(400, "PGRST100", message, details);
}

interface PgLikeError {
  message: string;
  code?: unknown;
  detail?: unknown;
  hint?: unknown;
}

function isPgLikeError(err: unknown): err is PgLikeError {
  return typeof err === "object" && err !== null && "message" in err && typeof err.message === "string";
}

/** PostgREST v12 SQLSTATE → HTTP status mapping (subset that matters for this app). */
export function httpStatusForSqlState(code: string): number {
  if (code === "23503" || code === "23505") return 409;
  if (code === "42883" || code === "42P01") return 404;
  if (code === "42501") return 403;
  if (code === "25006") return 405;
  if (code === "P0001") return 400;
  if (/^(08|53)/.test(code)) return 503;
  if (/^(0L|0P|28)/.test(code)) return 403;
  if (/^(09|25|2D|38|39|3B|40|54|55|57|58|F0|HV|P0|XX)/.test(code)) return 500;
  return 400;
}

/** Converts anything thrown while serving a request into a PostgREST error. */
export function toPgrstError(err: unknown): PgrstError {
  if (err instanceof PgrstError) return err;
  if (isPgLikeError(err)) {
    const code = typeof err.code === "string" && /^[0-9A-Z]{5}$/.test(err.code) ? err.code : null;
    const detail = typeof err.detail === "string" && err.detail !== "" ? err.detail : null;
    const hint = typeof err.hint === "string" && err.hint !== "" ? err.hint : null;
    if (code) return new PgrstError(httpStatusForSqlState(code), code, err.message, detail, hint);
    // Client-side value serialization failures in PGlite (e.g. a non-boolean for a boolean column).
    if (/^Invalid input for/i.test(err.message)) return new PgrstError(400, "22P02", err.message);
    return new PgrstError(500, "DEMO500", err.message);
  }
  return new PgrstError(500, "DEMO500", "Unexpected error in the demo backend");
}
