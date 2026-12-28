import { z } from "zod";
import { zodSummary } from "../log";

/**
 * The one way to turn a Supabase answer into typed data:
 *   readRows(source, schema, await db.from("x").select(...))
 * returns the Zod-parsed data, or throws DbError when the query failed or the rows do not
 * match the schema. route() and action() map DbError to 503 DB_UNAVAILABLE (src/lib/errors.ts).
 */

/** A database read or write failed, or answered with an unexpected shape. */
export class DbError extends Error {
  /** SQLSTATE / PostgREST code of the underlying error, when there is one (for logs). */
  readonly code: string | null;
  /** Public demo only: all that Next hands on to the screen when a page fails (ErrorScreen). */
  digest?: string;

  constructor(
    /** What was being read, e.g. "products" or "rpc:record_sale". */
    readonly source: string,
    cause: unknown,
  ) {
    super(`${source}: ${causeMessage(cause)}`, { cause });
    this.name = "DbError";
    this.code = causeCode(cause);
    if (process.env.PUBLIC_DEMO === "1" && this.code === "DEMO_BUSY") this.digest = this.code;
  }
}

function causeMessage(cause: unknown): string {
  if (cause instanceof z.ZodError) return `unexpected shape (${zodSummary(cause)})`;
  if (cause instanceof Error) return cause.message;
  if (typeof cause === "object" && cause !== null && "message" in cause && typeof cause.message === "string") return cause.message;
  return "unknown error";
}

function causeCode(cause: unknown): string | null {
  if (typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string" && cause.code !== "") return cause.code;
  return null;
}

/** Shape of every supabase-js answer ({ data, error }). */
export interface DbResult {
  data: unknown;
  error: unknown;
}

/** Parsed `data`, or DbError when `error` is set or `data` does not match `schema`. */
export function readRows<S extends z.ZodType>(source: string, schema: S, result: DbResult): z.output<S> {
  if (result.error) throw new DbError(source, result.error);
  const parsed = schema.safeParse(result.data);
  if (!parsed.success) throw new DbError(source, parsed.error);
  return parsed.data;
}
