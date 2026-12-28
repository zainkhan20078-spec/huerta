// Uva Blanca de Aledo: a shouldered bunch of long berries, with a lobed vine leaf
// and a tendril. The oval berry sets it apart from olives and almonds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";

// [x, y, tilt], back berries first so the front ones lie on top.
const BACK = [[462, 168, 18], [700, 150, -22], [436, 250, 30], [722, 262, -30], [478, 330, 24], [668, 362, -18], [612, 442, -6]];
const FRONT = [
  [506, 140, 14], [592, 122, 2], [660, 186, -14], [548, 196, -4], [488, 232, 16], [612, 232, -10], [684, 246, -20], [544, 278, 6],
  [634, 308, -12], [502, 296, 20], [580, 346, -2], [526, 384, 12], [630, 392, -10], [572, 436, 2], [560, 500, -4],
];

const art = {
  ground: INK.indigo,
  draw(r) {
    const stalk = brush([[650, -20], [614, 70], [590, 180], [578, 300], [566, 420]], [22, 7]);
    const twigs = [[[608, 92], [530, 126], [486, 186]], [[598, 130], [668, 150], [704, 210]], [[590, 220], [520, 262], [486, 320]], [[584, 260], [650, 300], [668, 356]]]
      .map((t) => brush(t, [11, 4]))
      .join("");

    return [
      vineLeaf(r, [350, 118], -24, 1.12),
      tendril(),
      ink(stalk + twigs, INK.cuero),
      BACK.map((b, i) => berry(r, `b${i}`, b, INK.oliva, INK.aceite)).join(""),
      FRONT.map((b, i) => berry(r, `f${i}`, b, INK.lima, INK.oliva)).join(""),
      ink(brush([[650, -24], [622, 56], [606, 112]], [30, 16]), INK.siena),
    ].join("");
  },
};

export default art;

function berry(r, id, [x, y, tilt], skin, shade) {
  const P = (pts) => place(pts, [x, y], tilt);
  const shape = smooth(oval(x, y, 36, 47, { count: 9, rot: tilt, jitter: 0.02, r }));
  // two flat plates and a freckle of bloom; a single bright glint would read as a glass bead
  return [
    ink(shape, shade),
    inside(`grape-${id}`, shape, ink(smooth(P(oval(-9, -9, 34, 45, { count: 9, r }))), skin) + ink(dots(r, 7, [x - 26, y - 34, x, y - 6], [2, 4]), INK.brote)),
    ink(smooth(oval(...P([[1, 40]])[0], 4.5, 4, { count: 6, r })), INK.nogal),
  ].join("");
}

/** Five lobes with a toothed edge and a vein running into each. */
function vineLeaf(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const outline = [
    [0, -150, 1], [22, -118], [40, -112, 1], [40, -74], [76, -92, 1], [92, -106], [132, -112, 1], [112, -70], [128, -54, 1], [92, -36],
    [86, -14], [122, -4], [162, 26, 1], [122, 34], [130, 60, 1], [88, 60], [78, 88, 1], [46, 70], [14, 50], [0, 78],
    [-14, 50], [-46, 70], [-78, 88, 1], [-88, 60], [-130, 60, 1], [-122, 34], [-162, 26, 1], [-122, -4], [-86, -14],
    [-92, -36], [-128, -54, 1], [-112, -70], [-132, -112, 1], [-92, -106], [-76, -92, 1], [-40, -74], [-40, -112, 1], [-22, -118],
  ];
  const veinsOut = [[[0, 74], [2, -40], [0, -136]], [[0, 62], [52, -28], [120, -100]], [[0, 62], [-52, -28], [-120, -100]], [[0, 66], [70, 40], [148, 28]], [[0, 66], [-70, 40], [-148, 28]]];
  return [
    ink(smooth(P(outline)), INK.verde),
    ink(smooth(P(outline.map(([x, y, c]) => [x * 0.9 - 8, y * 0.9 - 6, c]))), INK.hoja),
    ink(veinsOut.map((v) => brush(P(v), [9 * scale, 1.5])).join(""), INK.lima),
    ink(brush(P([[0, 70], [30, 108], [86, 118]]), [11, 8]), INK.oliva),
    inside("vine", smooth(P(outline)), ink(dots(r, 70, [at[0] - 150, at[1] - 150, at[0] + 150, at[1] + 90], [1.5, 3], (x, y) => Math.max(0, 1 - Math.hypot(x - at[0], y - at[1]) / 140)), INK.umbria, 'opacity="0.3"')),
  ].join("");
}

function tendril() {
  const pts = [[622, 60], [690, 40], [742, 74], [738, 126], [702, 132], [692, 102], [716, 88], [728, 102]];
  return ink(brush(pts, [8, 3], 80), INK.lima);
}
