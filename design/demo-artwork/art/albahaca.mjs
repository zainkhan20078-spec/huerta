// Albahaca, sold growing: broad cupped leaves crowding out of a clay pot. The pot
// is what no other herb in the shop has.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, smooth, veins } from "../lib/shapes.mjs";

const art = {
  ground: INK.cobalto,
  draw(r) {
    // [base x, base y, tip x, tip y, width, tone]  back to front
    const leaves = [
      [610, 250, 470, 66, 70, 0], [650, 230, 690, 10, 68, 0], [690, 260, 830, 120, 64, 0], [600, 330, 408, 248, 66, 0],
      [690, 340, 834, 290, 62, 0], [628, 260, 560, 44, 70, 1], [668, 270, 780, 60, 66, 1], [612, 336, 470, 180, 74, 1],
      [668, 340, 790, 212, 68, 1], [646, 320, 640, 130, 76, 2], [606, 380, 488, 336, 58, 2], [684, 372, 790, 362, 54, 2],
    ];
    const tones = [[INK.verde, INK.bosque], [INK.hoja, INK.verde], [INK.lima, INK.hoja]];
    return [
      ...[[650, 420, 560, 100], [652, 420, 690, 90], [650, 420, 480, 200], [654, 420, 800, 180]].map(([x0, y0, x1, y1]) => ink(brush([[x0, y0], [(x0 + x1) / 2, (y0 + y1) / 2 + 20], [x1, y1]], [20, 7]), INK.olivo)),
      ...leaves.map((l, i) => basil(l, tones[l[5]], i)),
      pot(r),
    ].join("");
  },
};

export default art;

/** A basil leaf is broad, pointed and cupped, its side veins sweeping to the tip. */
function basil([x0, y0, x1, y1, width], [fill, shade], i) {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const len = Math.hypot(dx, dy);
  const bow = (i % 2 ? 1 : -1) * 0.14;
  const midrib = [[x0, y0], [x0 + dx * 0.5 - dy * bow, y0 + dy * 0.5 + dx * bow], [x1, y1]];
  const half = (t) => Math.min(width, len * 0.42) * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.74))), 0.8);
  const blade = leaf(midrib, half, { steps: 60 });
  return [
    ink(blade.d, fill),
    ink(blade.halfD(1), shade),
    ink(brush(midrib, [10, 1.5]), INK.brote),
    ink(veins(blade, half, { from: 0.14, to: 0.66, count: 3, width: 6, angle: 38, reach: 0.74, curve: 0.55 }), INK.brote, 'opacity="0.8"'),
  ].join("");
}

function pot(r) {
  const body = smooth([[520, 424, 1], [650, 436], [784, 424, 1], [756, 620, 1], [650, 632], [548, 620, 1]]);
  const lip = smooth([[496, 374, 1], [650, 392], [808, 374, 1], [802, 428, 1], [650, 446], [502, 428, 1]]);
  return [
    ink(body, INK.teja),
    inside("pot", body, ink(smooth([[716, 420], [800, 420], [790, 640], [690, 640]]), INK.ladrillo) + ink(brush([[552, 452], [560, 520], [572, 590]], (t) => 20 * Math.sin(Math.PI * t)), INK.canela) + ink(dots(r, 60, [520, 440, 790, 620], [1.6, 3]), INK.ladrillo)),
    ink(smooth([[502, 372], [650, 350], [802, 372], [650, 394]]), INK.nogal),
    ink(lip, INK.teja),
    inside("lip", lip, ink(smooth([[730, 360], [830, 360], [830, 460], [710, 460]]), INK.ladrillo) + ink(brush([[510, 388], [650, 408], [796, 388]], () => 9, 40), INK.canela)),
  ].join("");
}
