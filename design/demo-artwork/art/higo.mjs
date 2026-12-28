// Higo: the small late fig, round and purple. One is quartered and pulled open like a
// flower to show the crimson seeded heart in its white wall.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, smooth } from "../lib/shapes.mjs";
import { disc, frame, mould, packed, pip, stroke, swell } from "../lib/fruit.mjs";

const BODY = [
  [0, -104], [13, -96], [20, -72], [46, -52], [82, -16], [94, 30], [78, 70], [42, 92], [0, 98], [-42, 92], [-78, 70],
  [-94, 30], [-82, -16], [-46, -52], [-20, -72], [-13, -96],
];

const art = {
  ground: INK.lavanda,
  draw(r) {
    return [
      leaf(r),
      fig(r, "a", [556, 186], -16, 1.04),
      fig(r, "b", [716, 172], 22, 0.96),
      opened(r, 638, 424),
    ].join("");
  },
};

export default art;

function fig(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const ribs = [-62, -34, -8, 20, 48, 72].map((x) => swell(P([[x * 0.14, -86], [x * 0.66, -38], [x, 30], [x * 0.62, 90]]), 5)).join("");
  const box = [at[0] - 100 * scale, at[1] - 110 * scale, at[0] + 100 * scale, at[1] + 110 * scale];
  return [
    mould(`fig-${id}`, BODY, { at, rot, scale, shade: INK.key, lit: INK.ciruela, f: 0.92, dx: -12, dy: -12 }, [
      ink(P.d([[-40, -54], [-66, -6], [-62, 46], [-34, 68], [-20, 20], [-16, -40]]), INK.vino),
      ink(ribs, INK.violeta),
      // still green where it met the twig
      ink(P.d([[0, -108], [20, -86], [28, -58], [4, -70], [-22, -56], [-20, -86]]), INK.oliva),
      ink(dots(r, 60, box, [1.5, 2.8], (x, y) => Math.max(0, 1 - Math.hypot(x - at[0] + 34, y - at[1] + 8) / 70)), INK.lila),
    ].join("")),
    stroke(P([[0, -100], [2, -120], [14, -134]]), [17, 12], INK.oliva),
    ink(disc(r, ...P.point(0, 93), 12, 7, { rot }), INK.nogal),
  ].join("");
}

/** Four quarters folded back from the eye, seed side up. */
function opened(r, cx, cy) {
  const petal = [[0, 6], [58, -34], [86, -96], [66, -148], [22, -178], [0, -204, 1], [-22, -178], [-66, -148], [-86, -96], [-58, -34]];
  const turns = [-46, 44, 134, 224];
  const part = (rot, f, dx = 0, dy = 0) => smooth(frame([cx + dx, cy + dy], rot, 0.82)(petal.map(([x, y, c]) => [x * f, y * f - (1 - f) * 92, c])));
  const skin = turns.map((t) => ink(part(t, 1.1, 8, 14), INK.key) + ink(part(t, 1.1), INK.ciruela)).join("");
  const faces = turns
    .map((t, i) => {
      const P = frame([cx, cy], t, 0.82);
      const pulp = part(t, 0.74);
      const seeds = packed(r, (x, y) => (x / 48) ** 2 + (y / 62) ** 2 < 1, [-48, -62, 48, 62], 22)
        .map(([x, y]) => pip(...P.point(x, y - 92), 14, 8.5, t + (r() - 0.5) * 70))
        .join("");
      return [
        ink(part(t, 0.93), INK.cream),
        ink(pulp, INK.carmin),
        inside(`fig-open-${i}`, pulp, ink(part(t, 0.42), INK.granate) + ink(brush(P([[0, -8], [0, -90], [0, -156]]), [15, 3]), INK.rosa)),
        ink(seeds, INK.paja),
      ].join("");
    })
    .join("");
  return [skin, faces, ink(disc(r, cx, cy, 24, 22, { jitter: 0.2 }), INK.rosa)].join("");
}

/** A fig leaf behind: broad rounded lobes. */
function leaf(r) {
  const outline = [
    [640, 168], [566, 196], [478, 186], [520, 132], [420, 108], [398, 52], [486, 46], [520, 62], [500, -30], [566, -38],
    [628, 30], [654, -44], [724, -30], [708, 46], [806, 4], [846, 62], [772, 100], [840, 150], [790, 190], [712, 150],
  ];
  const d = smooth(outline);
  const veins = [[[650, 160], [560, 110], [432, 66]], [[650, 160], [590, 80], [540, -18]], [[650, 160], [660, 70], [682, -18]], [[650, 160], [724, 84], [826, 40]], [[650, 160], [734, 136], [814, 164]], [[650, 160], [574, 170], [510, 178]]];
  return [
    ink(d, INK.verde),
    ink(smooth(outline.map(([x, y]) => [x * 0.95 + 24, y * 0.93 - 2])), INK.hoja),
    inside("fig-leaf", d, ink(veins.map((v) => brush(v, [13, 2])).join(""), INK.lima) + ink(dots(r, 60, [420, -20, 830, 180], [2, 4]), INK.verde)),
  ].join("");
}
