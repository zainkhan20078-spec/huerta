// Lima: a small round green citrus with thin skin and a blunt little nipple. Cut in
// wedges, as it goes into a glass.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { disc, frame, shrink, stroke } from "../fruit-kit.mjs";

const BODY = [
  [-168, 4], [-160, -54], [-120, -112], [-48, -142], [40, -142], [112, -114], [156, -60], [170, -20], [192, -4, 1],
  [172, 16], [156, 66], [112, 116], [40, 142], [-48, 142], [-120, 114], [-160, 62],
];

// seen from the side: the straight cut along the top, the round skin below
const WEDGE = [[-128, -6, 1], [-60, -22], [0, -26], [60, -22], [128, -6, 1], [102, 48], [56, 84], [0, 96], [-56, 84], [-102, 48]];

const art = {
  ground: INK.vino,
  draw(r) {
    return [
      foliage([[500, 92], [430, 40], [340, 44], [262, 116]], pointed(52, 0.82), { side: -1, width: 5 }),
      foliage([[512, 92], [470, 4], [420, -30], [330, -30]], pointed(44, 0.82), { side: 1, width: 5 }),
      whole(r, [584, 188], 34),
      wedge(r, "a", [762, 318], 58, 0.96),
      wedge(r, "b", [608, 446], -16, 1.04),
      wedge(r, "c", [736, 508], 14, 1.04),
    ].join("");
  },
};

export default art;

function whole(r, at, rot) {
  const P = frame(at, rot, 1.04);
  const body = P.d(BODY);
  const lit = smooth(frame([at[0] - 17, at[1] - 16], rot, 1.04)(shrink(BODY, 0.91)));
  const box = [at[0] - 200, at[1] - 180, at[0] + 200, at[1] + 180];
  return [
    ink(body, INK.verde),
    inside(
      "lime",
      body,
      ink(lit, INK.lima) +
        ink(lit, INK.hoja, 'opacity="0.5"') +
        // the pored skin
        ink(dots(r, 300, box, [2, 3.6], (x, y) => 0.2 + Math.max(0, (x - at[0]) / 190 + (y - at[1]) / 170)), INK.verde) +
        ink(dots(r, 70, box, [1.6, 2.6]), INK.lima) +
        ink(glint(r, at[0], at[1], 164, 138, { from: 184, to: 266, at: 0.74, count: 70, rot: 12 }), INK.brote),
    ),
    ink(disc(r, ...P.point(-160, 3), 15, 13), INK.aceite),
  ].join("");
}

function wedge(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const layer = (f, fy = f) => P.d(shrink(WEDGE, f, fy).map(([x, y, c]) => [x, y - (1 - fy) * 18, c]));
  let vesicles = "";
  for (let i = 0; i < 9; i++) {
    const a = ((22 + i * 17) * Math.PI) / 180;
    const tip = [Math.cos(a) * 88, -16 + Math.sin(a) * 66];
    vesicles += brush(P([[Math.cos(a) * 16, -16 + Math.sin(a) * 12], [tip[0] * 0.6, tip[1] * 0.6 - 3], tip]), (t) => 2 + 9 * t * (1 - t * 0.55), 12);
  }
  let walls = "";
  for (const deg of [52, 90, 128]) {
    const a = (deg * Math.PI) / 180;
    walls += brush(P([[0, -20], [Math.cos(a) * 100, -16 + Math.sin(a) * 78]]), [5, 8]);
  }
  return [
    ink(smooth(frame([at[0] + 9, at[1] + 15], rot, scale)(WEDGE)), INK.umbria),
    ink(P.d(WEDGE), INK.hoja),
    ink(layer(0.9, 0.87), INK.brote),
    inside(`lime-${id}`, layer(0.82, 0.77), ink(layer(0.82, 0.77), INK.lima) + ink(vesicles, INK.brote) + ink(walls, INK.brote)),
    stroke(P([[-106, -12], [0, -24], [106, -12]]), [7, 7], INK.paper),
    ink(smooth(oval(...P.point(0, -14), 15 * scale, 9 * scale, { count: 8, rot, r })), INK.paper),
  ].join("");
}
