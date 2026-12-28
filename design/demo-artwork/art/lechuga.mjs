// Lechuga romana: a tall, tight head of long frilled leaves folded round a pale
// heart, on a short white base.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, oval, smooth, veins } from "../lib/shapes.mjs";

const art = {
  ground: INK.ladrillo,
  draw(r) {
    // back to front: [midrib, half width, blade, shade, rib, phase]
    // The leaves stand close and nearly upright: a romaine is a tall tight head,
    // where chard and spinach fan out.
    const layers = [
      [[[636, 590], [520, 420], [486, 240], [486, 56]], 82, INK.verde, INK.bosque, INK.lima, 0],
      [[[666, 590], [752, 420], [776, 230], [762, 30]], 82, INK.verde, INK.bosque, INK.lima, 1.4],
      [[[646, 596], [586, 400], [578, 200], [578, -22]], 100, INK.hoja, INK.verde, INK.brote, 2.2],
      [[[660, 596], [700, 400], [700, 190], [684, -36]], 98, INK.hoja, INK.verde, INK.brote, 0.6],
      [[[638, 604], [552, 470], [524, 312], [522, 128]], 74, INK.lima, INK.oliva, INK.paper, 3.1],
      [[[670, 604], [738, 470], [742, 310], [728, 140]], 72, INK.lima, INK.oliva, INK.paper, 4.2],
      [[[650, 612], [624, 450], [618, 280], [620, 72]], 86, INK.brote, INK.lima, INK.paper, 1.1],
      [[[660, 616], [668, 500], [662, 370], [660, 210]], 54, INK.brote, INK.paja, INK.paper, 2.8],
    ];
    // the whole head, moved in from the edge
    const moved = layers.map(([midrib, ...rest]) => [midrib.map(([x, y]) => [x - 40, y]), ...rest]);
    return [
      ...moved.map(([midrib, width, fill, shade, rib, phase], i) => frond(r, midrib, width, fill, shade, rib, phase, i)),
      // the cut base
      ink(smooth([[552, 540], [610, 522], [672, 540], [676, 640], [550, 640]]), INK.paper),
      ink(brush([[588, 544], [594, 640]], [13, 9]) + brush([[638, 540], [630, 640]], [12, 8]), INK.brote),
      ink(smooth(oval(612, 600, 30, 8, { count: 8, r })), INK.cream),
    ].join("");
  },
};

export default art;

function frond(r, midrib, width, fill, shade, rib, phase, i) {
  // narrow at the foot, widest near a blunt, frilled top
  const half = (t) => width * Math.min(1, 0.22 + t * 1.25) * Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (t - 0.62) / 0.38), 2.2)), 0.5);
  // a romaine margin ripples gently; a deeper frill would turn it into a Chinese cabbage
  const blade = leaf(midrib, half, { steps: 130, wave: 5, waves: 8, phase });
  const tip = midrib[3];
  return [
    ink(blade.d, fill),
    ink(blade.halfD(1), shade),
    ink(veins(blade, half, { from: 0.22, to: 0.82, count: 5, width: 9, angle: 34, reach: 0.66, curve: 0.5 }), rib, 'opacity="0.7"'),
    ink(brush(midrib.slice(0, 3).concat([[midrib[2][0] * 0.3 + tip[0] * 0.7, midrib[2][1] * 0.3 + tip[1] * 0.7]]), [23, 2]), rib),
    i < 6 ? "" : inside(`heart-${i}`, blade.d, ink(dots(r, 20, [tip[0] - width, tip[1], tip[0] + width, tip[1] + 200], [2, 3.4]), INK.lima)),
  ].join("");
}
