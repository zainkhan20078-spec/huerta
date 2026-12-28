// Rábano: a tied bunch of small rose-crimson radishes with white feet and whip tails under a
// fan of rough leaves, and one halved to show the crisp white inside.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, leaf, oval, place, smooth, veins } from "../lib/shapes.mjs";
import { mixed, plated } from "../lib/veg.mjs";

const TIE = [646, 156];

const art = {
  ground: INK.salvia,
  draw(r) {
    // [centre, lean, size], back ones first
    const bulbs = [
      [[520, 242], 40, 0.96], [[762, 262], -40, 0.94], [[578, 316], 20, 1.04], [[714, 344], -18, 1.0], [[640, 250], 2, 1.06],
    ];
    return [
      greens(r, "l1", [TIE, [556, 118], [468, 36], [352, 34]], 56),
      greens(r, "l2", [TIE, [600, 66], [556, -16], [486, -52]], 58),
      greens(r, "l3", [TIE, [690, 60], [760, -14], [846, -20]], 60),
      greens(r, "l4", [TIE, [642, 80], [648, 8], [668, -56]], 52),
      greens(r, "l5", [TIE, [734, 112], [804, 88], [848, 138]], 48),
      // each stalk runs from its radish up into the tie
      ...bulbs.map(([[x, y]]) => ink(brush([[x, y - 60], [(x + TIE[0]) / 2, (y + TIE[1]) / 2 - 30], TIE], [15, 13]), INK.oliva)),
      ...bulbs.map(([at, lean, size], i) => radish(r, i, at, lean, size)),
      ink(brush([[596, 150], [646, 176], [700, 152]], [27, 25]), INK.cuero),
      ink(brush([[598, 143], [646, 168], [696, 145]], [7, 6]), INK.arcilla),
      half(r, [610, 484], 76),
    ].join("");
  },
};

export default art;

function greens(r, id, midrib, width) {
  const half = (t) => {
    const u = (t - 0.34) / 0.66;
    if (u <= 0) return 5;
    return 5 + width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.75))), 0.75) * (1 + 0.14 * Math.sin(u * 17));
  };
  const b = leaf(midrib, half, { steps: 90, wave: 4, waves: 9, phase: width });
  return [
    ink(b.d, INK.hoja),
    ink(b.halfD(1), INK.verde),
    ink(brush(midrib, [13, 2]), INK.lima),
    ink(veins(b, half, { from: 0.46, to: 0.84, count: 3, width: 7, angle: 42, reach: 0.68 }), INK.lima, 'opacity="0.85"'),
  ].join("");
}

function radish(r, i, at, lean, size) {
  const P = (pts) => place(pts, at, lean, size);
  const BODY = [[0, -76], [40, -68], [70, -34], [74, 10], [56, 52], [28, 78], [8, 96], [0, 108, 1], [-8, 96], [-30, 78], [-58, 52], [-74, 10], [-70, -34], [-40, -68]];
  const body = smooth(P(BODY));
  const foot = smooth(P([[-90, 46], [-44, 34], [-10, 52], [22, 36], [52, 50], [90, 40], [90, 140], [-90, 140]]));
  const c = P([[0, 0]])[0];
  return [
    ink(brush(P([[0, 100], [6, 138], [-12, 164], [-4, 196]]).map((p) => [p[0], p[1]]), [9, 1.6], 20), INK.cream),
    // the shadow it throws on the radish behind
    ink(smooth(place(BODY, [at[0] + 8, at[1] + 10], lean, size * 1.05)), INK.vino),
    plated(
      `radish-${i}`,
      body,
      INK.granate,
      mixed(smooth(P(BODY.map(([x, y, k]) => [x * 0.92 - 8, y * 0.93 - 7, k]))), INK.carmin, INK.lila, 0.3) +
        ink(foot, INK.paper) +
        ink(dots(r, 26, [c[0] - 70, c[1] + 10, c[0] + 70, c[1] + 80], [2, 4], (x, y) => Math.max(0, 1 - Math.abs(y - c[1] - 42 * size) / 24)), INK.paper) +
        ink(glint(r, c[0], c[1], 72 * size, 76 * size, { from: 174, to: 252, at: 0.7, count: 22, size: 4.6, rot: lean }), INK.rosa),
    ),
    ink(smooth(oval(...P([[0, -74]])[0].slice(0, 2), 14 * size, 8 * size, { count: 8, rot: lean, jitter: 0.2, r })), INK.aceite),
  ].join("");
}

function half(r, [cx, cy], R) {
  const shape = (f, dx = 0, dy = 0) =>
    smooth([[0, -0.98], [0.58, -0.86], [0.94, -0.38], [0.96, 0.18], [0.64, 0.7], [0.26, 0.96], [0, 1.24, 1], [-0.26, 0.96], [-0.64, 0.7], [-0.96, 0.18], [-0.94, -0.38], [-0.58, -0.86]].map(([x, y, c]) => [cx + dx + x * R * f, cy + dy + y * R * f, c]));
  return [
    ink(brush([[cx, cy + R * 1.14], [cx + 10, cy + R * 1.56], [cx - 8, cy + R * 1.84]], [8, 1.6], 14), INK.cream),
    ink(shape(1, 11, 17), INK.granate),
    mixed(shape(1), INK.carmin, INK.lila, 0.2),
    ink(shape(0.86), INK.paper),
    // crisp white flesh, faintly glassy towards the middle, with fine threads running in
    ink(shape(0.52), INK.cream, 'opacity="0.55"'),
    ink(
      [[-0.72, -0.4], [-0.78, 0.16], [-0.46, 0.62], [0.5, 0.62], [0.78, 0.1], [0.68, -0.44], [0.1, -0.74]]
        .map(([x, y]) => brush([[cx + x * R, cy + y * R], [cx + x * R * 0.52, cy + y * R * 0.52]], [6, 1.4], 8))
        .join(""),
      INK.lavanda,
    ),
    ink(dots(r, 18, [cx - R * 0.5, cy - R * 0.5, cx + R * 0.5, cy + R * 0.6], [1.8, 3]), INK.lavanda),
  ].join("");
}
