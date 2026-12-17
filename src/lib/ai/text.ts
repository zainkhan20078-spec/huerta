/** Pure text helpers shared by invoice post-processing and crate matching. */

const ES = "es-ES";

/** "Plátano Piña" -> "Platano Pina" (removes all combining marks, including the ñ tilde). */
export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/\p{M}+/gu, "");
}

export function collapseSpaces(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Accent- and case-insensitive comparison key: "Tomate  DANIELA (cat. I)" -> "tomate daniela cat i". */
export function foldText(s: string): string {
  return collapseSpaces(stripAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, " "));
}

/** "TOMATE DANIELA" -> "Tomate daniela". */
export function sentenceCase(s: string): string {
  const lower = collapseSpaces(s).toLocaleLowerCase(ES);
  return lower.charAt(0).toLocaleUpperCase(ES) + lower.slice(1);
}

/**
 * First `max` UTF-16 units of `s`, without leaving half of a surrogate pair (emoji) at
 * the end. The result never exceeds `max` units, hence never `max` characters in SQL.
 */
export function sliceUnits(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** Truncates at a word boundary (never mid-word unless a single word is longer than max). */
export function truncateWords(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : sliceUnits(s, max)).trim();
}

/** Trimmed, single-spaced string of at most `max` UTF-16 units, or null when empty. */
export function cleanOptional(s: string | null | undefined, max = 200): string | null {
  if (typeof s !== "string") return null;
  const v = collapseSpaces(s);
  return v ? sliceUnits(v, max).trim() || null : null;
}
