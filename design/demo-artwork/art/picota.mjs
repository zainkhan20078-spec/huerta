// Picota, the Jerte cherry that is picked without its stalk: big, almost black-red,
// each with a bare pit where the stalk stayed on the tree. Sold here in a paper cone.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, poly, smooth } from "../lib/shapes.mjs";
import { disc, mould, pip } from "../lib/fruit.mjs";

const BODY = [[0, -60], [30, -74], [66, -60], [82, -20], [76, 26], [48, 62], [0, 76], [-48, 62], [-76, 26], [-82, -20], [-66, -60], [-30, -74]];

// [x, y, the way its stalk pit faces, scale], back of the heap first
const HEAP = [
  [622, 108, -20, 0.94], [736, 116, 34, 0.9], [540, 190, -46, 0.96], [676, 180, 8, 1.04], [792, 212, 48, 0.94],
  [590, 260, -14, 1.02], [720, 266, 22, 1.06], [500, 292, -52, 0.9], [652, 318, -2, 1.0], [790, 310, 30, 0.92],
];

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [
      HEAP.map(([x, y, rot, s], i) => picota(r, `h${i}`, x, y, rot, s)).join(""),
      cone(r),
      picota(r, "loose", 568, 476, -30, 0.92),
      cut(r, 800, 516, 64),
    ].join("");
  },
};

export default art;

function picota(r, id, x, y, rot, scale) {
  const a = (rot * Math.PI) / 180;
  const pit = [x + Math.sin(a) * 42 * scale, y - Math.cos(a) * 42 * scale];
  return mould(`picota-${id}`, BODY, { at: [x, y], rot, scale, shade: INK.key, lit: INK.granate, f: 0.91, dx: -11, dy: -12 }, [
    ink(disc(r, x - 24 * scale, y - 16 * scale, 24 * scale, 30 * scale, { rot: 34, jitter: 0.18 }), INK.carmin, 'opacity="0.8"'),
    ink(glint(r, x, y, 80 * scale, 72 * scale, { from: 180, to: 252, at: 0.68, count: 20, size: 4.6 }), INK.rosa),
    // the pit: a shallow hollow with the pale scar of the stalk, lit on its far wall
    ink(disc(r, pit[0] + 2, pit[1] + 3, 17 * scale, 12 * scale, { rot }), INK.carmin),
    ink(disc(r, pit[0] - 1, pit[1] - 1, 15 * scale, 10 * scale, { rot }), INK.key),
  ].join(""));
}

/** A twist of brown paper, mouth up and a little tipped. */
function cone(r) {
  const paper = poly([[476, 300], [560, 372], [660, 386], [760, 360], [842, 280], [744, 640], [668, 640]]);
  return [
    ink(paper, INK.arcilla),
    inside(
      "picota-cone",
      paper,
      ink(poly([[476, 300], [560, 372], [640, 384], [700, 640], [668, 640]]), INK.cream) +
        ink(poly([[640, 384], [660, 386], [760, 360], [842, 280], [770, 560], [700, 640]]), INK.paja, 'opacity="0.55"') +
        ink(brush([[500, 344], [612, 470], [704, 640]], [8, 8]) + brush([[842, 300], [752, 440], [690, 640]], [6, 6]), INK.cuero) +
        ink(dots(r, 110, [480, 300, 840, 600], [1.6, 3]), INK.canela),
    ),
    ink(brush([[476, 300], [560, 372], [660, 386], [760, 360], [842, 280]], [18, 18], 64), INK.paper),
  ].join("");
}

/** Halved: dark flesh, the pale stone in the middle. */
function cut(r, cx, cy, R) {
  return [
    ink(disc(r, cx + 8, cy + 13, R, R * 0.96), INK.key),
    ink(disc(r, cx, cy, R, R * 0.96), INK.vino),
    ink(disc(r, cx, cy, R * 0.86, R * 0.82), INK.carmin),
    ink(disc(r, cx, cy, R * 0.52, R * 0.5, { jitter: 0.12, count: 11 }), INK.granate),
    ink(smooth([[cx, cy - 30], [cx + 24, cy - 10], [cx + 20, cy + 18], [cx, cy + 30], [cx - 20, cy + 18], [cx - 24, cy - 10]]), INK.arcilla),
    ink(pip(cx - 4, cy - 2, 34, 22, 0), INK.cream),
  ].join("");
}
