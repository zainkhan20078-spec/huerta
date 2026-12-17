import type { z } from "zod";

/**
 * Structured server logs. Every call writes ONE JSON line:
 *   {"level":"error","event":"route.failed","route":"pos/sales","request_id":"…","err":{"name":"DbError","message":"…","code":"57014"}}
 *
 * Event names are dotted and lower-case ("<area>.<what happened>").
 *
 * Redaction policy (the only one in the app):
 * - fields accept primitives only (string | number | boolean | null): no objects, payloads or images;
 * - a field named like a secret (pin, secret, token, password, authorization, cookie) is written as "[redacted]";
 * - errors are reduced to { name, message (≤ 300 chars), code } plus the same for their cause; no stacks.
 */

export type LogValue = string | number | boolean | null;
export type LogFields = Readonly<Record<string, LogValue>>;

type Level = "info" | "warn" | "error";

interface ErrorSummary {
  name: string;
  message: string;
  code: string | null;
  cause?: ErrorSummary;
}

const SECRET_FIELD = /(^|_)(pin|secret|token|password|authorization|cookie)(_|$)/i;
const RESERVED_FIELDS = new Set(["level", "event", "err"]);
const MAX_MESSAGE = 300;
const MAX_ZOD_ISSUES = 5;

function stringProp(value: object, key: string): string | null {
  const v: unknown = Reflect.get(value, key);
  return typeof v === "string" && v !== "" ? v : null;
}

function summarize(err: unknown, withCause = true): ErrorSummary {
  if (typeof err !== "object" || err === null) {
    return { name: typeof err, message: String(err).slice(0, MAX_MESSAGE), code: null };
  }
  const summary: ErrorSummary = {
    name: err instanceof Error ? err.name : (stringProp(err, "name") ?? "Object"),
    message: (stringProp(err, "message") ?? "").slice(0, MAX_MESSAGE),
    code: stringProp(err, "code"),
  };
  if (withCause && err instanceof Error && err.cause !== undefined) summary.cause = summarize(err.cause, false);
  return summary;
}

function write(level: Level, event: string, fields: LogFields, err: unknown): void {
  const entry: Record<string, unknown> = { level, event };
  for (const [key, value] of Object.entries(fields)) {
    if (!RESERVED_FIELDS.has(key)) entry[key] = SECRET_FIELD.test(key) ? "[redacted]" : value;
  }
  if (err !== undefined) entry.err = summarize(err);
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export const log = {
  /** Normal operation worth keeping (a cron run finished, a scan used a fallback). */
  info: (event: string, fields: LogFields = {}, err?: unknown): void => write("info", event, fields, err),
  /** Degraded but handled: the user still got an answer. */
  warn: (event: string, fields: LogFields = {}, err?: unknown): void => write("warn", event, fields, err),
  /** Something failed and needs a human: alert on level=error. */
  error: (event: string, fields: LogFields = {}, err?: unknown): void => write("error", event, fields, err),
};

/** First issues of a ZodError as "path:code, path:code" (no input values), for log fields and DbError messages. */
export function zodSummary(error: z.ZodError): string {
  return error.issues
    .slice(0, MAX_ZOD_ISSUES)
    .map((issue) => `${issue.path.map(String).join(".") || "(root)"}:${issue.code}`)
    .join(", ");
}
