import { z } from "zod";

/**
 * Zod schemas for values read back from Postgres (table rows, RPC jsonb, Realtime payloads).
 * numeric and bigint normally arrive as JSON numbers, but PostgREST and Realtime may send
 * them as strings, so both are accepted. Unlike z.coerce.number(), null, "" and booleans
 * are rejected instead of silently becoming 0 or 1.
 *
 * Use z.coerce only for form fields and query strings, never for database values.
 */

const NUMERIC_TEXT = /^-?\d+(\.\d+)?$/;

/** numeric / bigint / int column. */
export const DbNum = z.union([z.number(), z.string().trim().regex(NUMERIC_TEXT).transform(Number)]);

/** Integer column (int, bigint, smallint). */
export const DbInt = DbNum.pipe(z.number().int());

/** uuid column. */
export const DbId = z.uuid();

/** Many-to-one embeds arrive as an object; tolerate a one-element array too. */
export function firstIfArray(v: unknown): unknown {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}
