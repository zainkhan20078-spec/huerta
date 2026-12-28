/**
 * The one status-colour map. Every badge, pill and notice picks its colours here, so
 * "ok", "warn" and "alert" look the same on the till and on the owner's screens.
 *
 * - ok: done / healthy (primary green)
 * - warn: needs attention, nothing lost (amber)
 * - alert: failed or blocked (alert red, soft)
 * - neutral: plain information, counts
 * - promo: the OFERTA badge (the shop's yellow price card)
 */
export type Tone = "ok" | "warn" | "alert" | "neutral" | "promo";

export interface ToneClasses {
  border: string;
  bg: string;
  text: string;
  /** Solid colour for a small status dot. */
  dot: string;
}

export const TONE_CLASSES: Record<Tone, ToneClasses> = {
  ok: { border: "border-primary/40", bg: "bg-primary-soft", text: "text-primary-press", dot: "bg-primary" },
  warn: { border: "border-warn/40", bg: "bg-warn-soft", text: "text-warn-ink", dot: "bg-warn" },
  alert: { border: "border-alert/40", bg: "bg-alert-soft", text: "text-alert-ink", dot: "bg-alert" },
  neutral: { border: "border-line", bg: "bg-surface", text: "text-ink", dot: "bg-ink-faint" },
  promo: { border: "border-cartel", bg: "bg-cartel", text: "text-on-cartel", dot: "bg-on-cartel" },
};

/** border + background + text classes of a tone, for a bordered element. */
export function toneClass(tone: Tone): string {
  const t = TONE_CLASSES[tone];
  return `${t.border} ${t.bg} ${t.text}`;
}
