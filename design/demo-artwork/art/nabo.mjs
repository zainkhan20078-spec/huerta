// Nabo: a squat white globe stained purple where it stood out of the soil, a thin tail, and rough
// lobed leaves. One is cut to show it is white right through.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, place, smooth, veins } from "../lib/shapes.mjs";
import { plated } from "../lib/veg.mjs";

const art = {
  ground: INK.coral,
  draw(r) {
    return [
      // leaves, lobed along the lower half
      lobed(r, "l1", [[520, 150], [430, 84], [350, 70], [262, 96]], 66),
      lobed(r, "l2", [[548, 130], [540, 50], [490, -6], [430, -40]], 70),
      lobed(r, "l3", [[706, 196], [690, 110], [720, 40], [782, -30]], 78),
      lobed(r, "l4", [[588, 138], [616, 70], [606, 10], [626, -56]], 66),
      turnip(r, "back", [718, 290], 112, 26),
      turnip(r, "front", [530, 262], 140, -22),
      half(r, [642, 462], 116),
    ].join("");
  },
};

export default art;

/** A turnip leaf: a big end lobe and smaller ones stepping down the white midrib. */
function lobed(r, id, midrib, width) {
  const half = (t) => {
    if (t < 0.1) return 7;
    const end = width * Math.sqrt(Math.max(0, 1 - ((t - 0.74) / 0.27) ** 2));
    const side = t < 0.52 ? width * 0.7 * Math.max(0, Math.sin((t - 0.1) * 23)) * (0.3 + t) : 0;
    return Math.max(7 * (t < 0.6 ? 1 : 0), end, side);
  };
  const b = leaf(midrib, half, { steps: 110, wave: 4, waves: 7, phase: width });
  return [
    ink(b.d, INK.hoja),
    ink(b.halfD(1), INK.verde),
    ink(brush(midrib, [16, 2]), INK.brote),
    ink(veins(b, half, { from: 0.5, to: 0.86, count: 3, width: 8, angle: 40, reach: 0.7 }), INK.brote, 'opacity="0.85"'),
  ].join("");
}

function turnip(r, id, at, R, lean) {
  const P = (pts) => place(pts.map(([x, y, c]) => [x * R, y * R, c]), at, lean);
  const BODY = [[-0.12, -0.84], [0.34, -0.86], [0.78, -0.62], [1.04, -0.12], [0.94, 0.38], [0.6, 0.72], [0.2, 0.86], [0.04, 1.08, 1], [-0.18, 0.86], [-0.58, 0.72], [-0.94, 0.38], [-1.04, -0.12], [-0.82, -0.62], [-0.44, -0.84]];
  const body = smooth(P(BODY));
  // where the purple stops: an uneven tide line a little above the middle
  const stain = smooth(P([[-1.3, -1.3], [1.3, -1.3], [1.3, -0.1], [0.9, -0.2], [0.56, 0.04], [0.14, -0.14], [-0.24, 0.02], [-0.6, -0.18], [-1.3, -0.02]]));
  const box = [at[0] - R * 1.2, at[1] - R * 1.2, at[0] + R * 1.2, at[1] + R * 1.2];
  const tail = P([[0.02, 0.98], [0.12, 1.4], [-0.14, 1.66], [-0.04, 1.96]]).map((p) => [p[0], p[1]]);
  return [
    ink(brush(tail, [R * 0.13, 2], 24), INK.cream),
    plated(
      `turnip-${id}`,
      body,
      INK.lavanda,
      ink(smooth(P(BODY.map(([x, y, c]) => [x * 0.93 - 0.1, y * 0.93 - 0.08, c]))), INK.paper) +
        ink(stain, INK.violeta) +
        ink(smooth(P([[-0.86, -0.3], [-0.64, -0.62], [-0.24, -0.74], [0.16, -0.64], [-0.26, -0.44], [-0.56, -0.2]])), INK.lila, 'opacity="0.65"') +
        ink(dots(r, 130, box, [2, 4.6], (x, y) => Math.max(0, 1 - Math.abs(y - at[1] + R * 0.02) / (R * 0.24))), INK.violeta) +
        ink(dots(r, 70, box, [1.8, 3.4], (x, y) => Math.max(0, (x - at[0]) / R + (y - at[1]) / R - 0.3)), INK.lila) +
        // the fine rings where rootlets were
        ink([0.24, 0.44, 0.62].map((y) => brush(P([[0.2, y], [0.5, y - 0.02], [0.78, y - 0.14]]), (t) => 7 * Math.sin(Math.PI * t) + 0.5, 14)).join(""), INK.lila),
    ),
    // the crown the leaves rise from
    ink(smooth(P([[-0.3, -0.82], [-0.16, -0.98], [0.06, -0.9], [0.22, -1], [0.32, -0.82], [0, -0.74]])), INK.oliva),
  ].join("");
}

function half(r, [cx, cy], R) {
  const at = (x, y) => [cx + x * R, cy + y * R];
  const shape = (f, dx = 0, dy = 0) =>
    smooth([[0, -0.82], [0.56, -0.76], [0.96, -0.3], [0.98, 0.22], [0.66, 0.62], [0.2, 0.78], [0.04, 0.98, 1], [-0.16, 0.78], [-0.64, 0.62], [-0.98, 0.22], [-0.96, -0.3], [-0.54, -0.76]].map(([x, y, c]) => [cx + dx + x * R * f, cy + dy + y * R * f, c]));
  return [
    ink(brush([at(0.04, 0.9), at(0.16, 1.3), at(0, 1.5)], [15, 2], 14), INK.cream),
    ink(shape(1, 12, 20), INK.lila),
    ink(shape(1), INK.violeta),
    inside("turnip-cut", shape(1), ink(smooth([at(-1.3, -0.06), at(-0.4, -0.16), at(0.3, -0.04), at(1.3, -0.14), at(1.3, 1.3), at(-1.3, 1.3)]), INK.lavanda)),
    ink(shape(0.9), INK.paper),
    ink(shape(0.62), INK.cream, 'opacity="0.75"'),
    ink(shape(0.5), INK.paper),
    ink(dots(r, 40, [cx - R * 0.6, cy - R * 0.5, cx + R * 0.6, cy + R * 0.6], [1.8, 3.4]), INK.lavanda),
  ].join("");
}
