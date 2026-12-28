// Patata Agria: long, lumpy, yellow-buff potatoes with their eyes, and one cut to
// show the deep yellow flesh.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";

// lumpy but never waisted: a pinched middle would make it a peanut
const TUBER = [
  [-194, -14], [-166, -76], [-100, -108], [-14, -122], [72, -124], [150, -100], [194, -44], [198, 34], [156, 90],
  [84, 116], [-4, 122], [-88, 114], [-154, 84], [-192, 40],
];

const art = {
  ground: INK.indigo,
  draw(r) {
    return [
      potato(r, "back", [700, 188], 52, 0.78, [[-90, -40], [40, -56], [112, 20]]),
      potato(r, "front", [488, 200], -24, 1.04, [[-134, -26], [-60, 52], [-14, -50], [74, 6], [138, -40], [110, 60]]),
      cutHalf(r, [640, 440], 18),
    ].join("");
  },
};

export default art;

/** An eye: a shallow crease with two tiny buds, only a little darker than the skin. */
function eye(r, P, x, y) {
  const crease = brush(P([[x - 19, y + 2], [x - 3, y - 7], [x + 18, y]]), (t) => 7.5 * Math.sin(Math.PI * t) + 0.8, 16);
  const under = brush(P([[x - 13, y + 8], [x - 1, y + 4], [x + 11, y + 9]]), (t) => 6 * Math.sin(Math.PI * t), 12);
  const buds = [[-4, 2], [6, 4]].map(([dx, dy]) => smooth(oval(...P([[x + dx, y + dy]])[0], 3, 2.6, { count: 6, r }))).join("");
  return ink(under, INK.canela) + ink(crease + buds, INK.siena);
}

function potato(r, id, at, rot, scale, eyes) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(TUBER));
  const box = [at[0] - 220, at[1] - 180, at[0] + 220, at[1] + 180];
  return [
    ink(body, INK.canela),
    inside(
      `potato-${id}`,
      body,
      ink(smooth(P(TUBER.map(([x, y]) => [x * 0.93 - 14, y * 0.9 - 14]))), INK.arcilla) +
        ink(smooth(P(oval(-60, -46, 92, 40, { count: 13, jitter: 0.2, r }))), INK.paja, 'opacity="0.6"') +
        ink(dots(r, 110, box, [1.4, 3]), INK.cuero, 'opacity="0.85"') +
        // a little earth still on the skin
        ink(dots(r, 70, box, [2, 4.6], (x, y) => Math.max(0, (x - at[0]) / 190 + (y - at[1]) / 130 - 0.15)), INK.cuero),
    ),
    eyes.map(([x, y]) => eye(r, P, x, y)).join(""),
  ].join("");
}

function cutHalf(r, at, rot) {
  const P = (pts) => place(pts, at, rot, 0.86);
  const face = (f) => smooth(P(TUBER.map(([x, y]) => [x * f, y * (f + (f - 1) * 0.6)])));
  return [
    ink(smooth(place(TUBER, [at[0] + 14, at[1] + 24], rot, 0.86)), INK.siena),
    ink(face(1), INK.canela),
    ink(face(0.94), INK.paja),
    // the faint ring where the flesh changes
    ink(face(0.76), INK.oro, 'opacity="0.55"'),
    ink(face(0.72), INK.paja),
    inside("cut", face(0.68), ink(dots(r, 70, [at[0] - 130, at[1] - 80, at[0] + 130, at[1] + 80], [2, 4.4]), INK.cream)),
  ].join("");
}
