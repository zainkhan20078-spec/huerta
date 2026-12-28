// Albahaca, sold growing: a bush of small cupped leaves set in crossed pairs, filling a
// clay pot. The pot is what no other herb in the shop has.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, smooth, veins } from "../lib/shapes.mjs";

const art = {
  ground: INK.cielo,
  draw(r) {
    const back = [INK.verde, INK.bosque, INK.hoja];
    const mid = [INK.hoja, INK.verde, INK.lima];
    const front = [INK.hoja, INK.verde, INK.brote];
    // [centre x, centre y, leaf length, turn of the lower pair, tones]  furthest first
    const sprigs = [
      [640, 150, 118, -12, back], [540, 232, 112, 26, back], [762, 214, 112, -30, back], [700, 310, 104, 8, back],
      [596, 318, 104, -16, mid], [770, 326, 100, 24, mid], [512, 338, 92, -34, mid],
      [622, 170, 98, 40, mid], [722, 138, 96, -40, mid], [666, 262, 108, -4, front], [566, 274, 90, 58, front], [744, 268, 92, -56, front],
    ];
    const stems = [[[640, 396], [636, 260], [640, 156]], [[610, 396], [556, 320], [544, 236]], [[690, 396], [748, 310], [760, 218]], [[656, 396], [700, 300], [722, 144]]]
      .map((l) => ink(brush(l, [14, 7], 30), INK.olivo))
      .join("");
    // grown out from the middle of the pot so the bush fills the top of the picture
    const bush = `<g transform="translate(652 396) scale(1.14) translate(-652 -396)">${stems + sprigs.map((s, i) => sprig(s, i)).join("")}</g>`;
    return bush + pot(r);
  },
};

export default art;

/** Basil grows in crossed pairs: two leaves opposite, two young ones across them. */
function sprig([x, y, size, turn, tones], n) {
  const leaves = [[turn, 1], [turn + 180, 1], [turn - 90, 0.66], [turn + 72, 0.5]];
  return leaves
    .map(([deg, f], k) => {
      const a = (deg * Math.PI) / 180;
      // seen a little from above, so the reach up and down is shortened
      const tip = [x + Math.cos(a) * size * f, y + Math.sin(a) * size * f * 0.72 - size * f * 0.16];
      return basil([x, y], tip, k > 1 ? [INK.lima, INK.hoja, INK.brote] : tones, `s${n}-${k}`, k % 2 ? -1 : 1);
    })
    .join("");
}

/** A basil leaf: broad at the shoulder, drawn to a point, and cupped about its midrib. */
function basil([x0, y0], [x1, y1], [fill, shade, vein], id, side) {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const len = Math.hypot(dx, dy);
  const bow = side * 0.14;
  const midrib = [[x0, y0], [x0 + dx * 0.5 + dy * bow, y0 + dy * 0.5 - dx * bow], [x1, y1]];
  const half = (t) => len * 0.34 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.72))), 0.82);
  const blade = leaf(midrib, half, { steps: 48 });
  return [
    ink(blade.d, fill),
    inside(id, blade.d, ink(blade.halfD(x1 > x0 ? -1 : 1), shade)),
    ink(brush(midrib.slice(0, 2).concat([[x0 + dx * 0.88, y0 + dy * 0.88]]), [7, 1.4]) + veins(blade, half, { from: 0.2, to: 0.62, count: 2, width: 5, angle: 40, reach: 0.72, curve: 0.55 }), vein, 'opacity="0.85"'),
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
