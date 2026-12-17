import { z } from "zod";

/**
 * Pure parsing of owner actions coming from the bots:
 *  - Telegram callback_data / WhatsApp quick-reply ButtonPayload: "approve:<uuid>" | "reject:<uuid>"
 *  - WhatsApp free text: "APROBAR 1a2b3c4d" / "RECHAZAR 1a2b3c4d" (also APPROVE / REJECT)
 */

export type TransferAction = "approve" | "reject";

export interface TransferActionCommand {
  action: TransferAction;
  transferId: string;
}

export interface TransferCodeCommand {
  action: TransferAction;
  /** Lower-case canonical uuid prefix (8..36 chars). */
  code: string;
}

// Any 8-4-4-4-12 hex id (not only RFC-variant v4): seed data may use fixed ids.
const GuidSchema = z.guid();

const ACTION_DATA = /^(approve|reject):([0-9a-f-]{36})$/i;

/** Parses "approve:<uuid>" / "reject:<uuid>" (Telegram callback_data, Twilio ButtonPayload). */
export function parseActionData(data: string | null | undefined): TransferActionCommand | null {
  if (!data) return null;
  const m = ACTION_DATA.exec(data.trim());
  if (!m) return null;
  const id = m[2].toLowerCase();
  if (!GuidSchema.safeParse(id).success) return null;
  return { action: m[1].toLowerCase() === "approve" ? "approve" : "reject", transferId: id };
}

/** Builds the callback payload (<= 64 bytes, Telegram's callback_data limit). */
export function actionData(action: TransferAction, transferId: string): string {
  return `${action}:${transferId}`;
}

const APPROVE_VERBS = new Set(["aprobar", "approve", "aprueba"]);
const TEXT_COMMAND =/^\s*(aprobar|approve|aprueba|rechazar|reject|rechaza)\s+#?([0-9a-f][0-9a-f-]{7,35})\s*[.!]?\s*$/i;

/** Parses "APROBAR 1a2b3c4d" / "RECHAZAR 1a2b3c4d" (case-insensitive, also English verbs). */
export function parseTextCommand(body: string | null | undefined): TransferCodeCommand | null {
  if (!body) return null;
  const m = TEXT_COMMAND.exec(body);
  if (!m) return null;
  const verb = m[1].toLowerCase();
  const code = m[2].toLowerCase();
  if (uuidPrefixBounds(code) === null) return null;
  return { action: APPROVE_VERBS.has(verb) ? "approve" : "reject", code };
}

const UUID_LOW = "00000000-0000-0000-0000-000000000000";
const UUID_HIGH = "ffffffff-ffff-ffff-ffff-ffffffffffff";

/**
 * Inclusive [lo, hi] uuid range covering every id that starts with `prefix`
 * (canonical lower-case form, dashes at their canonical positions). Postgres
 * orders uuids byte-wise, which matches the lexical order of the canonical text,
 * so `id between lo and hi` is an exact, index-friendly prefix match.
 */
export function uuidPrefixBounds(prefix: string): { lo: string; hi: string } | null {
  const p = prefix.toLowerCase();
  if (p.length < 8 || p.length > 36) return null;
  for (let i = 0; i < p.length; i++) {
    const isDashPos = UUID_LOW[i] === "-";
    if (isDashPos ? p[i] !== "-" : !/[0-9a-f]/.test(p[i])) return null;
  }
  return { lo: p + UUID_LOW.slice(p.length), hi: p + UUID_HIGH.slice(p.length) };
}

export type PrefixResolution = { kind: "none" } | { kind: "unique"; transferId: string } | { kind: "ambiguous"; count: number };

/** Classifies the pending transfers found for a code (defensively re-checks the prefix). */
export function resolvePrefix(code: string, candidateIds: readonly string[]): PrefixResolution {
  const p = code.toLowerCase();
  const matches = [...new Set(candidateIds.map((id) => id.toLowerCase()).filter((id) => id.startsWith(p)))];
  if (matches.length === 0) return { kind: "none" };
  if (matches.length === 1) return { kind: "unique", transferId: matches[0] };
  return { kind: "ambiguous", count: matches.length };
}
