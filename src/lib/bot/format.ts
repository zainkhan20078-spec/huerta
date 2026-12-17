import type { BotLocale } from "@/lib/env";
import { CRATE_WORDS, formatCrates, formatEur, formatInt, formatKgNumber, pluralWord, roundHalfUp, type CountWords } from "@/lib/money";

/**
 * Pure text helpers shared by every bot channel (Telegram HTML, WhatsApp, plain).
 * No I/O, no env access: safe to unit test and to import anywhere on the server.
 */

/** How a message body is marked up for its delivery channel. */
export type MessageStyle = "telegram-html" | "whatsapp" | "plain";

// ---------------------------------------------------------------------------
// Escaping
// ---------------------------------------------------------------------------

/** Telegram HTML parse mode only requires &, < and > to be escaped outside attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** XML text/attribute escaping for TwiML responses. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ---------------------------------------------------------------------------
// Style kit: the only place that knows each channel's markup
// ---------------------------------------------------------------------------

export interface StyleKit {
  readonly style: MessageStyle;
  /** Escapes untrusted text (product / shop names) for the channel. */
  text(value: string): string;
  /** Bold; the argument is raw text and is escaped here. */
  bold(value: string): string;
  /** Italic; the argument is raw text and is escaped here. */
  italic(value: string): string;
  /** Monospaced block of raw lines (escaped here). Use for aligned number tables. */
  mono(lines: readonly string[]): string;
}

const KITS: Record<MessageStyle, StyleKit> = {
  "telegram-html": {
    style: "telegram-html",
    text: escapeHtml,
    bold: (v) => `<b>${escapeHtml(v)}</b>`,
    italic: (v) => `<i>${escapeHtml(v)}</i>`,
    mono: (lines) => `<pre>${lines.map(escapeHtml).join("\n")}</pre>`,
  },
  whatsapp: {
    style: "whatsapp",
    text: (v) => v,
    bold: (v) => `*${v}*`,
    italic: (v) => `_${v}_`,
    mono: (lines) => "```" + lines.join("\n") + "```",
  },
  plain: {
    style: "plain",
    text: (v) => v,
    bold: (v) => v,
    italic: (v) => v,
    mono: (lines) => lines.join("\n"),
  },
};

export function styleKit(style: MessageStyle): StyleKit {
  return KITS[style];
}

// ---------------------------------------------------------------------------
// Locale-aware number formatting (es uses the shared es-ES formatters in money.ts)
// ---------------------------------------------------------------------------

const enKg = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const enEur = new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const enOneDecimal = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const enInt = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

/** Integer grams -> "12,345 kg" (es) / "12.345 kg" (en). Exact: 3 decimals = whole grams. */
export function fmtKg(grams: number, locale: BotLocale): string {
  return `${locale === "es" ? formatKgNumber(grams) : enKg.format(grams / 1000)} kg`;
}

/** 12.5 -> "12,50 €" (es) / "€12.50" (en). */
export function fmtEur(eur: number, locale: BotLocale): string {
  return locale === "es" ? formatEur(eur) : enEur.format(eur);
}

/** One-decimal crate estimate: 4.25 -> "4,3" / "4.3" (value must already be rounded by money.gramsToCrates). */
export function fmtCrates(crates: number, locale: BotLocale): string {
  return locale === "es" ? formatCrates(crates) : enOneDecimal.format(crates);
}

/**
 * 32.45 -> "32,5 %" (es) / "32.5%" (en); always one decimal so report columns line up.
 * es goes through formatCrates, money.ts's one-decimal es-ES formatter (same grouping rule).
 */
export function fmtPercent(value: number, locale: BotLocale): string {
  const v = roundHalfUp(value, 1);
  return locale === "es" ? `${formatCrates(v)} %` : `${enOneDecimal.format(v)}%`;
}

export function fmtInt(value: number, locale: BotLocale): string {
  return locale === "es" ? formatInt(value) : enInt.format(value);
}

/** "2026-12-16" -> "16/12/2026" without going through Date (no timezone shifts). */
export function fmtIsoDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) throw new RangeError(`Invalid ISO date: ${isoDate}`);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

// ---------------------------------------------------------------------------
// Monospace table alignment
// ---------------------------------------------------------------------------

export type ColumnAlign = "left" | "right";

/**
 * Pads cells so columns line up in a monospaced block. Columns are separated by
 * two spaces; trailing whitespace is trimmed. Rows may have fewer cells than
 * columns (missing cells render empty).
 */
export function alignColumns(rows: ReadonlyArray<ReadonlyArray<string>>, align: readonly ColumnAlign[]): string[] {
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 0, [...cell].length);
    });
  }
  return rows.map((row) =>
    widths
      .map((w, i) => {
        const cell = row[i] ?? "";
        const pad = " ".repeat(Math.max(0, w - [...cell].length));
        return (align[i] ?? "left") === "right" ? pad + cell : cell + pad;
      })
      .join("  ")
      .trimEnd(),
  );
}

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

function hardSplit(line: string, maxLen: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < line.length; i += maxLen) out.push(line.slice(i, i + maxLen));
  return out;
}

function trimBlankEdges(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start++;
  while (end > start && lines[end - 1].trim() === "") end--;
  return lines.slice(start, end);
}

/**
 * Splits a message into chunks of at most `maxLen` characters on line boundaries.
 * When a split is needed it prefers the last blank line (paragraph break) of the
 * current chunk, as long as that keeps the chunk at least half full, so report
 * blocks stay together. Lines longer than `maxLen` are hard-split.
 */
export function chunkText(text: string, maxLen: number): string[] {
  if (maxLen < 16) throw new RangeError("maxLen too small");
  if (text.length <= maxLen) return text.length === 0 ? [] : [text];

  const lines = text.split("\n").flatMap((l) => (l.length > maxLen ? hardSplit(l, maxLen) : [l]));
  const chunks: string[] = [];
  let buf: string[] = [];
  let bufLen = 0; // length of buf.join("\n")

  const flush = (upTo: number): void => {
    const head = trimBlankEdges(buf.slice(0, upTo));
    if (head.length > 0) chunks.push(head.join("\n"));
    buf = trimBlankEdges(buf.slice(upTo));
    bufLen = buf.length === 0 ? 0 : buf.join("\n").length;
  };

  for (const line of lines) {
    for (;;) {
      const next = buf.length === 0 ? line.length : bufLen + 1 + line.length;
      if (next <= maxLen) {
        buf.push(line);
        bufLen = next;
        break;
      }
      // Overflow: cut at the last paragraph break if it keeps this chunk >= half full.
      const lastBlank = buf.lastIndexOf("");
      const headLen = lastBlank > 0 ? buf.slice(0, lastBlank).join("\n").length : 0;
      flush(lastBlank > 0 && headLen >= maxLen / 2 ? lastBlank : buf.length);
    }
  }
  flush(buf.length);
  return chunks;
}

const HTML_TAG = /<(\/?)(b|strong|i|em|u|ins|s|strike|del|code|pre|blockquote|tg-spoiler)(?:\s[^>]*)?>/gi;

/**
 * Telegram rejects a whole message whose HTML is unbalanced. After chunking,
 * close tags left open at the end of a chunk and re-open them at the start of
 * the next one. Callers must leave headroom for the added tags.
 */
export function balanceHtmlChunks(chunks: readonly string[]): string[] {
  let carried: string[] = []; // opening tags (full text) still open from previous chunk
  return chunks.map((chunk) => {
    const stack: Array<{ name: string; open: string }> = carried.map((open) => ({ name: tagName(open), open }));
    for (const m of chunk.matchAll(HTML_TAG)) {
      const name = m[2].toLowerCase();
      if (m[1] === "/") {
        const idx = stack.map((s) => s.name).lastIndexOf(name);
        if (idx >= 0) stack.splice(idx, 1);
      } else {
        stack.push({ name, open: m[0] });
      }
    }
    const prefix = carried.join("");
    const suffix = [...stack].reverse().map((s) => `</${s.name}>`).join("");
    carried = stack.map((s) => s.open);
    return prefix + chunk + suffix;
  });
}

function tagName(openTag: string): string {
  const m = /^<([a-z-]+)/i.exec(openTag);
  return m ? m[1].toLowerCase() : "";
}

/** WhatsApp equivalent of balanceHtmlChunks for ``` monospace fences. */
export function balanceFenceChunks(chunks: readonly string[]): string[] {
  let open = false;
  return chunks.map((chunk) => {
    const fences = chunk.split("```").length - 1;
    const prefix = open ? "```" : "";
    const endsOpen = open !== (fences % 2 === 1);
    open = endsOpen;
    return prefix + chunk + (endsOpen ? "```" : "");
  });
}

// ---------------------------------------------------------------------------
// Pluralisation
// ---------------------------------------------------------------------------

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

const CRATE_WORDS_BY_LOCALE: Record<BotLocale, CountWords> = {
  es: CRATE_WORDS,
  en: { one: "crate", other: "crates" },
};

/**
 * "caja" / "cajas" (es), "crate" / "crates" (en), on the plural rule of money.formatCount
 * (Spanish and English agree on which counts are singular: exactly 1).
 */
export function crateWord(n: number, locale: BotLocale): string {
  return pluralWord(n, CRATE_WORDS_BY_LOCALE[locale]);
}
