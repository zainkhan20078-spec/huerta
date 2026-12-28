// Tomate Pera: long, narrow-shouldered plum tomatoes with a little point at the blossom end.
// Cut lengthways it shows two long chambers along a fleshy core, which the round salad tomato,
// cut across into four, never does.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, oval, place, smooth } from "../lib/shapes.mjs";
import { calyx, lifted, pip, plated, stalk } from "../lib/veg.mjs";

// stalk end up; about twice as long as wide, fuller below the middle
const PERA = [
  [0, -160], [34, -154], [54, -126], [62, -86], [76, -38], [90, 22], [86, 82], [66, 130], [36, 158], [8, 168, 1],
  [-22, 162], [-56, 140], [-82, 94], [-90, 34], [-78, -30], [-64, -84], [-56, -126], [-36, -154],
];

const art = {
  ground: INK.lila,
  draw(r) {
    return [
      whole(r, "back", [704, 176], -18, 0.96),
      whole(r, "front", [504, 204], 40, 1.1),
      half(r, [662, 452], 70, 1.02),
    ].join("");
  },
};

export default art;

function whole(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const top = P([[0, -152]])[0];
  const tip = P([[2, 166]])[0];
  return [
    plated(
      `pera-${id}`,
      smooth(P(PERA)),
      INK.granate,
      ink(smooth(P(lifted(PERA, 0.88, 0.95, -13, -6))), INK.rojo) +
        ink(dots(r, 60, [at[0] - 190, at[1] - 190, at[0] + 190, at[1] + 190], [1.8, 3.2], (x, y) => Math.max(0, (x - at[0]) / 130 + (y - at[1]) / 150 - 0.1)), INK.granate) +
        ink(glint(r, at[0], at[1], 92 * scale, 150 * scale, { from: 142, to: 236, at: 0.7, band: 0.07, count: 40, rot }), INK.rosa) +
        // a shallow shoulder crease
        ink(brush(P([[8, -156], [30, -112], [38, -54]]), (t) => 11 * Math.sin(Math.PI * t) + 1), INK.granate, 'opacity="0.7"'),
    ),
    ink(smooth(oval(tip[0], tip[1], 7 * scale, 6 * scale, { count: 6, r })), INK.nogal),
    calyx(r, top, { count: 5, length: 54 * scale, width: 13 * scale, rot: rot - 90, squash: 0.8 }),
    stalk([top, P([[4, -180]])[0], P([[20, -198]])[0]], [15 * scale, 10 * scale]),
  ].join("");
}

/** Lengthways: skin, thick wall, two long chambers of jelly and seed either side of the core. */
function half(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const face = (f) => smooth(P(lifted(PERA, f, f * 0.98 + 0.02)));
  const LEFT = [[-14, -100], [-40, -84], [-58, -38], [-64, 26], [-56, 84], [-34, 122], [-14, 132], [-18, 70], [-20, 4], [-16, -52]];
  const mirrored = LEFT.map(([x, y]) => [-x, y]);
  let seeds = "";
  for (let i = 0; i < 9; i++) {
    for (const side of [-1, 1]) {
      const y = -66 + i * 21 + (r() - 0.5) * 8;
      const x = side * (30 + (i % 2) * 11 + (r() - 0.5) * 5 + Math.max(0, 40 - Math.abs(y - 10)) * 0.08);
      const [[sx, sy]] = P([[x, y]]);
      seeds += pip(sx, sy, 8.5 * scale, 6 * scale, rot + side * (60 + i * 5));
    }
  }
  return [
    ink(smooth(place(PERA, [at[0] + 12, at[1] + 22], rot, scale)), INK.granate),
    ink(smooth(P(PERA)), INK.rojo),
    ink(face(0.89), INK.coral),
    ink(smooth(P(LEFT)) + smooth(P(mirrored)), INK.granate),
    ink(smooth(P(lifted(LEFT, 0.8, 0.86, -7, 4))) + smooth(P(lifted(mirrored, 0.8, 0.86, 7, 4))), INK.teja),
    ink(seeds, INK.cream),
    // the pale core running down from the stalk
    ink(brush(P([[0, -146], [0, -70], [-3, 30], [0, 104]]), (t) => 22 * (1 - t * 0.8) + 3, 40), INK.rosa),
    ink(brush(P([[0, -150], [0, -124], [0, -98]]), [17, 5]), INK.paja),
  ].join("");
}
