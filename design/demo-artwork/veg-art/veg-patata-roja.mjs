// Patata roja: small round potatoes with a thin rose-red skin, heaped on a wooden scoop, and one
// cut to show how pale it is inside. (The plain potato is shown half peeled, the Agria loose.)
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";
import { mixed, pip } from "../veg-lib.mjs";

const art = {
  ground: INK.salvia,
  draw(r) {
    return [
      scoopBack(),
      potato(r, "c", [726, 172], 36, 100, 74, 0.34),
      potato(r, "a", [526, 160], -26, 110, 76, 0.55),
      potato(r, "d", [508, 294], 14, 96, 70, 0.34),
      potato(r, "e", [764, 310], -44, 98, 70, 0.55),
      potato(r, "b", [642, 250], 52, 118, 84, 0.62),
      scoopFront(r),
      half(r, [604, 484], -14),
    ].join("");
  },
};

export default art;

function potato(r, id, at, rot, rx, ry, warmth) {
  const body = smooth(oval(at[0], at[1], rx, ry, { count: 11, rot, jitter: 0.045, r }));
  const lit = smooth(oval(at[0] - rx * 0.14, at[1] - ry * 0.16, rx * 0.95, ry * 0.9, { count: 11, rot, jitter: 0.03, r }));
  const box = [at[0] - rx, at[1] - rx, at[0] + rx, at[1] + rx];
  // shallow eyes, a crease with one bud at its end; never two level with each other or paired
  // buds, or the potato grows a face
  let eyes = "";
  let shadows = "";
  for (const [ex, ey, turn] of [[-0.5, 0.12, -62], [0.14, 0.46, 24], [0.42, -0.38, 58]]) {
    const P = (pts) => place(pts, [at[0] + ex * rx, at[1] + ey * ry], rot + turn);
    eyes += brush(P([[-14, 2], [-1, -5], [12, 1]]), (t) => 6 * Math.sin(Math.PI * t) + 0.8, 14);
    eyes += pip(...P([[11, 0]])[0], 3.8, 3.2);
    shadows += brush(P([[-10, 6], [0, 3], [9, 7]]), (t) => 6 * Math.sin(Math.PI * t), 10);
  }
  return [
    // the shadow it throws on its neighbour
    ink(smooth(oval(at[0] + 7, at[1] + 11, rx * 1.03, ry * 1.04, { count: 11, rot, jitter: 0.02, r })), INK.vino),
    ink(body, INK.granate),
    inside(
      `roja-${id}`,
      body,
      // an earthy red skin, matt: no shine and no bright speckles on a potato
      mixed(lit, INK.carmin, INK.arcilla, warmth * 0.55) +
        ink(smooth(oval(at[0] - rx * 0.26, at[1] - ry * 0.3, rx * 0.5, ry * 0.32, { count: 11, rot, jitter: 0.22, r })), INK.coral, 'opacity="0.6"') +
        ink(dots(r, 26, box, [1.6, 2.8]), INK.arcilla, 'opacity="0.8"') +
        ink(dots(r, 34, box, [2, 3.6], (x, y) => Math.max(0, (x - at[0]) / rx + (y - at[1]) / ry - 0.1)), INK.granate) +
        ink(shadows, INK.granate, 'opacity="0.6"') +
        ink(eyes, INK.vino),
    ),
  ].join("");
}

/** The far wall of the scoop, behind the heap. */
function scoopBack() {
  return ink(smooth([[420, 300, 1], [470, 232], [600, 214], [760, 252], [850, 330, 1], [760, 388], [560, 396]]), INK.siena);
}

/** The near wall and the handle. */
function scoopFront(r) {
  const wall = smooth([[420, 300, 1], [470, 342], [580, 372], [710, 372], [850, 330, 1], [834, 412], [746, 452], [600, 446], [488, 400]]);
  return [
    ink(brush([[760, 400], [812, 462], [848, 540], [866, 604]], [52, 46], 30), INK.cuero),
    ink(brush([[752, 402], [800, 462], [836, 540], [854, 604]], [15, 13], 30), INK.arcilla),
    ink(wall, INK.cuero),
    inside(
      "scoop",
      wall,
      ink(smooth([[400, 290, 1], [476, 342], [590, 372], [700, 372], [690, 416], [580, 420], [470, 384]]), INK.canela) +
        // the grain of the wood
        ink([[[470, 366], [560, 396], [700, 402]], [[560, 418], [660, 430], [790, 404]], [[640, 388], [720, 384], [800, 362]]].map((g) => brush(g, (t) => 8 * Math.sin(Math.PI * t) + 1, 24)).join(""), INK.siena, 'opacity="0.75"') +
        ink(dots(r, 40, [450, 340, 840, 450], [1.8, 3]), INK.siena),
    ),
    ink(brush([[424, 302], [500, 348], [600, 371], [710, 372], [846, 332]], [17, 17], 60), INK.arcilla),
  ].join("");
}

function half(r, at, rot) {
  const P = (pts) => place(pts, at, rot);
  const face = (f, dx = 0, dy = 0) => smooth(oval(at[0] + dx, at[1] + dy, 96 * f, 76 * f, { count: 11, rot, jitter: 0.03, r }));
  let flecks = "";
  for (let i = 0; i < 14; i++) flecks += pip(...P([[(r() - 0.5) * 110, (r() - 0.5) * 80]])[0].slice(0, 2), 4, 3);
  return [
    ink(face(1, 13, 20), INK.vino),
    ink(face(1), INK.carmin),
    ink(face(0.89), INK.cream),
    ink(face(0.62), INK.paja, 'opacity="0.55"'),
    ink(face(0.55), INK.cream),
    ink(flecks, INK.paper),
  ].join("");
}
