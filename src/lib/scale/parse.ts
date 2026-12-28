/**
 * Pure parsing of the ASCII output of RS-232 / USB commercial scales (spec §S4.1).
 *
 * Supported frame shapes (one reading per line):
 *   "ST,GS,+001.230kg"   status, weight type, signed weight + unit (the common format; not tested with a Dibal scale)
 *   "US,GS,+000.450kg"   US = unstable (in motion)
 *   "OL,GS,+999.999kg"   OL = overload (never sellable)
 *   "ST,NT,+0001.23 kg"  NT = net weight; short decimals are right-padded
 *   "ST,GS,+01230 g"     grams
 *   "  1.230 kg"         bare weight (continuous output without status => stable)
 *   "1,230kg"            decimal comma
 *   "S S     1.230 kg"   Mettler MT-SICS (S = stable, D = dynamic, + = overload)
 *
 * Grams are derived from the DIGIT STRING with integer arithmetic. Never
 * parseFloat(x) * 1000: 1.005 * 1000 = 1004.9999999999999 would truncate a gram.
 */

export type ScaleUnit = "kg" | "g";

export interface ScaleReading {
  /** Signed integer grams (negative = below tare; not sellable). */
  grams: number;
  /** grams / 1000, for display/derivations only. */
  kg: number;
  stable: boolean;
  overload: boolean;
  unit: ScaleUnit;
}

/** Longest unterminated tail the framer keeps; anything beyond is line noise (wrong baud rate, binary protocol). */
export const MAX_FRAME_BUFFER = 256;

/** Frames longer than this are not weight frames. */
const MAX_LINE_LENGTH = 64;

/**
 * Accumulates decoded text chunks from the serial port and yields complete lines.
 * Lines may be split across chunks arbitrarily (including between "\r" and "\n").
 */
export class LineFramer {
  private buffer = "";

  constructor(private readonly maxBuffer: number = MAX_FRAME_BUFFER) {}

  /** Appends a chunk and returns the complete, non-empty lines it terminated. */
  push(chunk: string): string[] {
    this.buffer += chunk;
    const parts = this.buffer.split(/\r\n|\r|\n/);
    this.buffer = parts.pop() ?? "";
    if (this.buffer.length > this.maxBuffer) {
      // Keep only the newest bytes: a newline may still arrive and the frame after it must parse.
      this.buffer = this.buffer.slice(-this.maxBuffer);
    }
    return parts.filter((line) => line.trim().length > 0 && line.length <= this.maxBuffer);
  }

  /** Unterminated tail (for diagnostics/tests). */
  get pending(): string {
    return this.buffer;
  }

  reset(): void {
    this.buffer = "";
  }
}

type Stability = "stable" | "unstable" | "overload";

const STATUS_CODES: Readonly<Record<string, Stability>> = { ST: "stable", US: "unstable", OL: "overload" };
/** Weight-type header codes we accept and ignore (gross / net / tare). */
const WEIGHT_TYPE_CODES: ReadonlySet<string> = new Set(["GS", "GR", "NT", "TR"]);

const WEIGHT_RE = /^([+-])?\s*(\d{1,7})(?:[.,](\d{1,6}))?\s*(kg|g)?$/i;
const MT_SICS_RE = /^S\s+([SD+-])\s*(.*)$/;

/**
 * Converts a decimal digit string to an integer number of 10^-scale units, half-up.
 * digitsToUnits("001", "230", 3) === 1230 ; digitsToUnits("1", "2345", 3) === 1235 (half-up on the 4th digit).
 */
export function digitsToUnits(intDigits: string, fracDigits: string, scale: number): number {
  const intPart = Number.parseInt(intDigits || "0", 10);
  const kept = fracDigits.slice(0, scale).padEnd(scale, "0");
  const fracPart = scale > 0 ? Number.parseInt(kept, 10) : 0;
  const roundUp = fracDigits.length > scale && fracDigits.charCodeAt(scale) >= "5".charCodeAt(0) ? 1 : 0;
  return intPart * 10 ** scale + fracPart + roundUp;
}

function overloadReading(): ScaleReading {
  return { grams: 0, kg: 0, stable: false, overload: true, unit: "kg" };
}

function parseWeight(text: string, stability: Stability): ScaleReading | null {
  const m = WEIGHT_RE.exec(text.trim());
  if (!m) return stability === "overload" ? overloadReading() : null;
  const [, sign, intDigits, fracDigits = "", unitRaw] = m;
  // Without a unit only a decimal value is unambiguous (EU scales print kg with 3 decimals).
  const unit: ScaleUnit | null = unitRaw ? (unitRaw.toLowerCase() === "kg" ? "kg" : "g") : fracDigits ? "kg" : null;
  if (unit === null) return null;
  const magnitude = digitsToUnits(intDigits, fracDigits, unit === "kg" ? 3 : 0);
  const grams = sign === "-" && magnitude !== 0 ? -magnitude : magnitude;
  const overload = stability === "overload";
  return { grams, kg: grams / 1000, stable: stability === "stable", overload, unit };
}

/** Scales wrap frames in STX/ETX and similar control bytes; drop them before matching. */
function stripControlChars(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) out += ch;
  }
  return out;
}

/** Parses one framed line. Returns null for anything that is not a weight frame. */
export function parseScaleLine(raw: string): ScaleReading | null {
  const line = stripControlChars(raw).trim();
  if (line.length === 0 || line.length > MAX_LINE_LENGTH) return null;

  const sics = MT_SICS_RE.exec(line);
  if (sics) {
    const flag = sics[1];
    if (flag === "+") return overloadReading();
    if (flag === "-") return null; // underload: no usable weight
    return parseWeight(sics[2], flag === "S" ? "stable" : "unstable");
  }

  let rest = line;
  let status: Stability | null = null;
  for (;;) {
    const header = /^([A-Za-z]{2})\s*,\s*/.exec(rest);
    if (!header) break;
    const code = header[1].toUpperCase();
    const st = STATUS_CODES[code];
    if (st) {
      if (status !== null) return null; // two status fields: not a frame we understand
      status = st;
    } else if (!WEIGHT_TYPE_CODES.has(code)) {
      return null;
    }
    rest = rest.slice(header[0].length);
  }

  // Continuous-output scales without a status field mark motion with a leading "?".
  if (status === null && rest.startsWith("?")) return parseWeight(rest.slice(1), "unstable");
  return parseWeight(rest, status ?? "stable");
}
