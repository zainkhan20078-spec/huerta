// Chayote: a pale green wrinkled pear whose deep furrows pucker into a mouth at the broad end,
// bristling a little, and cut to show its one flat seed.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, leaf, place, smooth, veins } from "../lib/shapes.mjs";
import { lifted, plated } from "../lib/veg.mjs";

// narrow stalk end up, broad puckered end down
const BODY = [
  [-6, -186], [42, -172], [74, -128], [90, -74], [132, -14], [158, 52], [148, 118], [112, 162], [62, 176], [18, 156, 1],
  [-22, 182], [-84, 172], [-134, 132], [-158, 62], [-134, -10], [-92, -68], [-74, -130], [-46, -172],
];

const art = {
  ground: INK.violeta,
  draw(r) {
    return [
      vine(),
      chayote(r, [500, 224], -14, 1.02),
      half([676, 436], 16, 0.8),
    ].join("");
  },
};

export default art;

function chayote(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(BODY));
  // five furrows, all heading for the mouth
  const furrows = [
    [[-40, -150], [-94, -30], [-100, 80], [-52, 150], [6, 156]],
    [[-12, -130], [-40, -20], [-44, 80], [-10, 156]],
    [[24, -140], [44, -30], [54, 80], [20, 154]],
    [[52, -120], [96, -10], [108, 90], [66, 150], [18, 160]],
  ];
  const groove = (pts, dx, w) => brush(P(pts.map(([x, y]) => [x + dx, y])), (t) => w * Math.sin(Math.PI * Math.min(1, t * 0.82 + 0.12)) + 1, 36);
  let bristles = "";
  // only a sparse, soft down: most chayote sold here is nearly smooth
  for (const [x, y] of [[-150, 40], [-138, 110], [-106, -44], [152, 36], [134, 138], [96, -68], [-70, 176]]) {
    const a = Math.atan2(y * 0.7, x);
    bristles += brush(P([[x * 0.96, y * 0.96], [x + Math.cos(a) * 16, y + Math.sin(a) * 13]]), [7, 1], 6);
  }
  const box = [at[0] - 200, at[1] - 220, at[0] + 200, at[1] + 220];
  return [
    ink(bristles, INK.brote),
    plated(
      "chayote",
      body,
      INK.oliva,
      ink(smooth(P(lifted(BODY, 0.9, 0.93, -13, -10))), INK.lima) +
        // deep furrows: dark floor, and only a thin catch of light on the far wall
        ink(furrows.map((f) => groove(f, 0, 21)).join(""), INK.oliva) +
        ink(furrows.map((f) => groove(f, -3, 8)).join(""), INK.aceite) +
        ink(furrows.map((f) => groove(f, 14, 7)).join(""), INK.pera) +
        ink(dots(r, 120, box, [1.8, 3.4]), INK.brote) +
        ink(dots(r, 80, box, [1.6, 3], (x, y) => Math.max(0, (x - at[0]) / 170 + (y - at[1]) / 190)), INK.aceite),
    ),
    // the pucker itself, and the stump of the stalk
    ink(brush(P([[-30, 162], [-6, 148], [18, 154], [38, 142]]), (t) => 18 * Math.sin(Math.PI * t) + 2, 24), INK.aceite),
    ink(brush(P([[18, 154], [12, 178]]), [13, 3]) + brush(P([[2, 156], [-16, 176]]), [11, 3]), INK.aceite),
    ink(brush(P([[0, -178], [2, -206], [20, -226]]).map((p) => [p[0], p[1]]), [28, 17], 20), INK.aceite),
  ].join("");
}

/** A tendril and one of the broad angled leaves of the vine. */
function vine() {
  const midrib = [[566, 62], [640, 18], [722, 20], [818, 74]];
  const half = (t) => 92 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.7))), 0.75) * (1 + 0.16 * Math.max(0, Math.sin(t * 15)));
  const b = leaf(midrib, half, { steps: 90, teeth: 3, toothCount: 22 });
  return [
    ink(b.d, INK.hoja),
    ink(b.halfD(1), INK.verde),
    ink(brush(midrib, [11, 2]), INK.lima),
    ink(veins(b, half, { count: 4, width: 7, angle: 44, reach: 0.74 }), INK.lima, 'opacity="0.85"'),
    ink(brush([[548, 40], [492, 8], [416, 22], [392, 70], [424, 100], [452, 82], [440, 60], [424, 66]], [9, 4], 80), INK.lima),
  ].join("");
}

function half(at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const face = (f) => smooth(P(lifted(BODY, f, f)));
  let fibres = "";
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    fibres += brush(P([[Math.cos(a) * 52, 26 + Math.sin(a) * 82], [Math.cos(a) * 84, 22 + Math.sin(a) * 112]]), [6, 1], 6);
  }
  return [
    ink(smooth(place(BODY, [at[0] + 12, at[1] + 20], rot, scale)), INK.aceite),
    ink(smooth(P(BODY)), INK.lima),
    ink(face(0.9), INK.brote),
    ink(face(0.78), INK.cream, 'opacity="0.55"'),
    ink(fibres, INK.salvia),
    // the one big flat seed in its snug slot
    ink(smooth(P([[0, -64], [30, -24], [40, 40], [24, 94], [0, 108], [-24, 94], [-40, 40], [-30, -24]])), INK.lima),
    ink(smooth(P([[0, -44], [21, -12], [28, 40], [16, 82], [0, 92], [-16, 82], [-28, 40], [-21, -12]])), INK.paper),
    ink(brush(P([[0, -26], [3, 30], [0, 76]]), (t) => 8 * Math.sin(Math.PI * t) + 1, 20), INK.cream),
  ].join("");
}
