/**
 * Public demo only: the crate label of each shop on the launcher and on its PIN screen.
 * A shop keeps its ground colour all year; the fruit follows the season in Zaragoza.
 * Pictures: public/demo/entrance/<slug>.webp (design/demo-artwork/entrance-pictures.mjs).
 */

export interface CrateLabel {
  src: string;
  /** Printed colour of the ground, painted before the picture arrives. */
  ground: string;
  /** Vertical focus: keeps the telling part of the fruit in the low band of a phone. */
  y: string;
}

type Season = "winter" | "spring" | "summer" | "autumn";
type Fruit = readonly [slug: string, y: string];

/** In shop order: orange on blue, red on lilac, green on brick. */
const GROUNDS = ["#2455a3", "#b8a2d0", "#af432b"] as const;

const FRUIT: Record<Season, readonly [Fruit, Fruit, Fruit]> = {
  winter: [["naranja", "62%"], ["granada", "60%"], ["borraja", "40%"]],
  spring: [["nispero", "44%"], ["fresa", "66%"], ["alcachofa", "60%"]],
  summer: [["melocoton", "66%"], ["tomate-rama", "42%"], ["melon-piel-de-sapo", "52%"]],
  autumn: [["calabaza", "42%"], ["uva-negra", "42%"], ["acelga", "58%"]],
};

/** `day` is a Madrid day, "YYYY-MM-DD" (madridToday() in src/lib/time.ts). Winter is December to February. */
export function seasonOf(day: string): Season {
  const month = Number(day.slice(5, 7));
  if (month === 12 || month <= 2) return "winter";
  if (month <= 5) return "spring";
  return month <= 8 ? "summer" : "autumn";
}

/** `position` is the shop's place in the list, from 0. There are three shops; a fourth would start again. */
export function crateLabel(position: number, day: string): CrateLabel {
  const i = (position % 3) as 0 | 1 | 2;
  const [slug, y] = FRUIT[seasonOf(day)][i];
  return { src: `/demo/entrance/${slug}.webp`, ground: GROUNDS[i], y };
}
