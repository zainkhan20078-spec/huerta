import { roundHalfUp } from "../money";
import { foldText } from "./text";

/**
 * Deterministic cross-check of Gemini's crate → invoice-line match.
 * Accent-insensitive token + character-bigram similarity of the detected produce
 * against product names and of the detected crate brand against `brand_name`.
 * Pure: no I/O, fully unit tested.
 */

export interface MatchCandidate {
  invoice_line_id: string;
  product_name: string;
  raw_product_name: string;
  brand_name: string | null;
  remaining_unallocated_crates: number;
  /** The day on the invoice (YYYY-MM-DD). */
  invoice_date?: string;
}

export interface RankedCandidate extends MatchCandidate {
  /** Combined 0..1 score used for ranking. */
  score: number;
  produce_score: number;
  /** null when either side has no brand to compare. */
  brand_score: number | null;
}

export interface Detection {
  produce: string | null;
  brand: string | null;
  crateCount: number;
}

export const PRODUCE_WEIGHT = 0.6;
export const BRAND_WEIGHT = 0.4;
/** Score multiplier when brands cannot be compared (the produce alone is weaker evidence). */
export const BRAND_UNKNOWN_FACTOR = 0.9;
/** Score multiplier when more crates are seen than are left on the line. */
export const OVER_COUNT_FACTOR = 0.85;
const TOKEN_MATCH_THRESHOLD = 0.8;

/** English/Spanish synonyms the model might use for produce, mapped to the shop's vocabulary. */
const SYNONYMS: Readonly<Record<string, string>> = {
  tomato: "tomate", tomatoes: "tomate", potatoes: "patata", apple: "manzana", pear: "pera", orange: "naranja", mandarin: "mandarina", tangerine: "mandarina",
  lemon: "limon", lime: "lima", banana: "platano", grape: "uva", grapes: "uva", peach: "melocoton", durazno: "melocoton",
  nectarine: "nectarina", plum: "ciruela", cherry: "cereza", strawberry: "fresa", watermelon: "sandia", melon: "melon",
  kiwi: "kiwi", avocado: "aguacate", pineapple: "pina", mango: "mango", persimmon: "caqui", kaki: "caqui", pomegranate: "granada",
  potato: "patata", papa: "patata", onion: "cebolla", garlic: "ajo", carrot: "zanahoria", pepper: "pimiento", cucumber: "pepino",
  zucchini: "calabacin", courgette: "calabacin", eggplant: "berenjena", aubergine: "berenjena", pumpkin: "calabaza",
  lettuce: "lechuga", spinach: "espinaca", chard: "acelga", cabbage: "col", repollo: "col", broccoli: "brocoli",
  cauliflower: "coliflor", artichoke: "alcachofa", leek: "puerro", celery: "apio", mushroom: "champinon", beet: "remolacha",
  beetroot: "remolacha", red: "rojo", green: "verde", yellow: "amarillo", white: "blanco", black: "negro",
};

const STOPWORDS: ReadonlySet<string> = new Set([
  "de", "del", "la", "las", "el", "los", "y", "con", "en", "a", "caja", "cajas", "kg", "the", "of", "and", "box", "boxes", "crate", "crates", "fresh", "fresco",
]);

/** Light Spanish plural stemming: tomates -> tomate, limones -> limon, naranjas -> naranja. */
export function stem(token: string): string {
  if (token.length > 4 && token.endsWith("es") && /[lnrdzj]es$/.test(token)) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

export function matchTokens(text: string): string[] {
  return foldText(text)
    .split(" ")
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t) && !/^\d+$/.test(t))
    .map((t) => stem(SYNONYMS[t] ?? SYNONYMS[stem(t)] ?? t));
}

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  const padded = ` ${s} `;
  for (let i = 0; i < padded.length - 1; i++) {
    const g = padded.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Sørensen–Dice coefficient over character bigrams (0..1). */
export function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ba = bigrams(a);
  const bb = bigrams(b);
  let overlap = 0;
  let total = 0;
  for (const [g, n] of ba) {
    overlap += Math.min(n, bb.get(g) ?? 0);
    total += n;
  }
  for (const n of bb.values()) total += n;
  return total === 0 ? 0 : (2 * overlap) / total;
}

/**
 * How well the detected text is covered by the reference text: share of detected
 * tokens that (fuzzily) appear in the reference, or whole-string bigram similarity,
 * whichever is higher. "tomate" vs "Tomate daniela" = 1.
 */
export function textSimilarity(detected: string, reference: string): number {
  const td = matchTokens(detected);
  const tr = matchTokens(reference);
  if (td.length === 0 || tr.length === 0) return 0;
  const covered = td.filter((t) => tr.some((u) => t === u || diceSimilarity(t, u) >= TOKEN_MATCH_THRESHOLD)).length;
  return Math.max(covered / td.length, diceSimilarity(td.join(" "), tr.join(" ")));
}

/** Brand similarity; containment ("Hnos. Pérez" in "Frutas Hnos Perez S.L.") counts as a strong match. */
export function brandSimilarity(detected: string | null, reference: string | null): number | null {
  const a = foldText(detected ?? "");
  const b = foldText(reference ?? "");
  if (!a || !b) return null;
  if (a === b) return 1;
  const contained = Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a));
  return Math.max(contained ? 0.9 : 0, diceSimilarity(a, b), textSimilarity(a, b) * 0.9);
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round3 = (n: number) => roundHalfUp(clamp01(n), 3);

export function scoreCandidate(candidate: MatchCandidate, detection: Detection): RankedCandidate {
  const produce = detection.produce
    ? Math.max(textSimilarity(detection.produce, candidate.product_name), textSimilarity(detection.produce, candidate.raw_product_name))
    : 0;
  const brand = brandSimilarity(detection.brand, candidate.brand_name);
  let score = brand === null ? produce * BRAND_UNKNOWN_FACTOR : PRODUCE_WEIGHT * produce + BRAND_WEIGHT * brand;
  if (detection.crateCount > candidate.remaining_unallocated_crates) score *= OVER_COUNT_FACTOR;
  return { ...candidate, score: round3(score), produce_score: round3(produce), brand_score: brand === null ? null : round3(brand) };
}

/** Candidates best-first: score desc, then more remaining crates, then input order. */
export function rankCandidates(candidates: readonly MatchCandidate[], detection: Detection): RankedCandidate[] {
  const ranked = candidates
    .map((c, i) => ({ ranked: scoreCandidate(c, detection), i }))
    .sort((x, y) => y.ranked.score - x.ranked.score || y.ranked.remaining_unallocated_crates - x.ranked.remaining_unallocated_crates || x.i - y.i)
    .map((x) => x.ranked);
  return newestDeliveryFirst(ranked);
}

/** How well the brand on the crate fits, in tenths: closer than that is no difference. */
const brandStep = (c: RankedCandidate) => Math.round((c.brand_score ?? 0) * 10);

/**
 * Of several lines of one product the newest delivery wins, whatever it has left, unless the brand
 * on the crate says otherwise. They only change places among themselves.
 */
function newestDeliveryFirst(ranked: readonly RankedCandidate[]): RankedCandidate[] {
  const groups = new Map<string, RankedCandidate[]>();
  for (const c of ranked) groups.set(foldText(c.product_name), [...(groups.get(foldText(c.product_name)) ?? []), c]);
  for (const group of groups.values()) group.sort((a, b) => brandStep(b) - brandStep(a) || (b.invoice_date ?? "").localeCompare(a.invoice_date ?? ""));
  return ranked.map((c) => groups.get(foldText(c.product_name))!.shift()!);
}

/** The pick among the lines of one product is never the model's: it is the first of them in the ranking. */
export function preferredLine(ranked: readonly RankedCandidate[], id: string): string {
  const picked = ranked.find((c) => c.invoice_line_id === id);
  return picked ? ranked.find((c) => foldText(c.product_name) === foldText(picked.product_name))!.invoice_line_id : id;
}

// ---------------------------------------------------------------------------
// Reconciling Gemini's pick with the deterministic ranking
// ---------------------------------------------------------------------------

/** Gemini's pick is kept against the ranking only from this confidence up. */
export const AI_OVERRIDE_CONFIDENCE = 0.75;
/** Minimum deterministic score to pick a line on its own. */
export const DETERMINISTIC_ACCEPT_SCORE = 0.6;
/** A candidate this close to the top score counts as tied with it. */
export const TIE_EPSILON = 0.05;
/** Below this the ranking has no real opinion about a candidate. */
export const AGREEMENT_MIN_SCORE = 0.35;

export type MatchAgreement = "agree" | "agree_none" | "ai_override" | "deterministic" | "none";

export interface MatchDecision {
  matchedId: string | null;
  /** 0..1, 2 decimals; reflects how much Gemini and the ranking agree. */
  confidence: number;
  agreement: MatchAgreement;
}

const decision = (matchedId: string | null, confidence: number, agreement: MatchAgreement): MatchDecision => ({
  matchedId,
  confidence: roundHalfUp(clamp01(confidence), 2),
  agreement,
});

/**
 * Rules (spec §S2 cross-check):
 *  - Gemini's id must be a candidate, otherwise it is treated as "no pick" with no confidence.
 *  - Agreement (Gemini's pick is the ranking's top, within TIE_EPSILON, with real support)
 *    -> keep it; confidence = 1 − (1 − ai)(1 − deterministic).
 *  - Disagreement -> keep Gemini's pick only if its confidence ≥ 0.75 (confidence scaled down by
 *    the weak deterministic support); else take the top ranked line when its score ≥ 0.6;
 *    else no match.
 */
export function resolveMatch(input: { ranked: readonly RankedCandidate[]; geminiLineId: string | null; geminiConfidence: number }): MatchDecision {
  const { ranked } = input;
  const aiConfidence = clamp01(Number.isFinite(input.geminiConfidence) ? input.geminiConfidence : 0);
  const wanted = input.geminiLineId?.trim().toLowerCase() ?? null;
  const aiPick = wanted ? (ranked.find((c) => c.invoice_line_id.toLowerCase() === wanted) ?? null) : null;
  const hallucinated = wanted !== null && aiPick === null;
  const top = ranked[0];
  if (!top) return decision(null, 0, "none");

  if (aiPick) {
    const supported = aiPick.score >= AGREEMENT_MIN_SCORE && aiPick.score >= top.score - TIE_EPSILON;
    if (supported) return decision(aiPick.invoice_line_id, 1 - (1 - aiConfidence) * (1 - aiPick.score), "agree");
    if (aiConfidence >= AI_OVERRIDE_CONFIDENCE) {
      return decision(aiPick.invoice_line_id, aiConfidence * (0.5 + 0.5 * aiPick.score), "ai_override");
    }
  } else if (!hallucinated) {
    // Gemini explicitly found no match.
    if (top.score < DETERMINISTIC_ACCEPT_SCORE) return decision(null, 0, "agree_none");
    if (aiConfidence >= AI_OVERRIDE_CONFIDENCE) return decision(null, 0, "ai_override");
  }

  if (top.score >= DETERMINISTIC_ACCEPT_SCORE) return decision(top.invoice_line_id, top.score * 0.75, "deterministic");
  return decision(null, 0, "none");
}
