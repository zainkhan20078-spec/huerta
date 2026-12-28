// Sandía: a great striped globe and a wedge off it, red with black pips and a thick
// pale rind.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth, spine } from "../lib/shapes.mjs";
import { disc, mould, pip } from "../lib/fruit.mjs";

const art = {
  ground: INK.lavanda,
  draw(r) {
    return [whole(r, 596, 160, 240, 214), wedge(r)].join("");
  },
};

export default art;

/** Ragged dark bands running pole to pole on a lighter skin, the stalk end tipped up and left. */
function whole(r, cx, cy, rx, ry) {
  const outline = oval(0, 0, rx, ry, { count: 16, jitter: 0.006, r });
  const tilt = (-22 * Math.PI) / 180;
  const turned = (x, y) => [cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)];
  let stripes = "";
  let fringe = "";
  // poles at the two ends of the long axis; each stripe bows by its own amount
  for (const u of [-0.8, -0.48, -0.16, 0.16, 0.48, 0.8]) {
    const line = [-1, -0.66, -0.3, 0.06, 0.4, 0.72, 1].map((t) => turned(t * rx * 1.02, u * ry * 1.06 * Math.cos((t * Math.PI) / 2.15) + (r() - 0.5) * 12));
    const points = spine(line, 44);
    const width = (t) => 6 + 24 * Math.sin(Math.PI * Math.min(0.98, t * 0.96 + 0.02));
    stripes += brush(line, width, 56);
    for (const p of points.filter((_, i) => i % 3 === 1)) {
      const side = r() > 0.5 ? 1 : -1;
      const reach = width(p.t) / 2 + 1;
      fringe += disc(r, p.x - p.ty * reach * side, p.y + p.tx * reach * side, 6 + r() * 9, 3 + r() * 3, { rot: (Math.atan2(p.ty, p.tx) * 180) / Math.PI + 34 * side, jitter: 0.45 });
    }
  }
  return mould("sandia", outline, { at: [cx, cy], shade: INK.verde, lit: INK.hoja, f: 0.93, dx: -16, dy: -14 }, [
    ink(stripes, INK.umbria),
    ink(fringe, INK.umbria),
    ink(dots(r, 200, [cx - rx, cy - ry, cx + rx, cy + ry], [1.8, 3.4]), INK.lima, 'opacity="0.8"'),
    ink(glint(r, cx, cy, rx, ry, { from: 196, to: 262, at: 0.8, count: 56 }), INK.brote),
  ].join(""));
}

function wedge(r) {
  // point uppermost, the rind curving along the foot
  const outer = [[642, 222, 1], [712, 318], [774, 420], [812, 504, 1], [748, 556], [662, 578], [574, 560], [516, 516, 1], [558, 418], [604, 312]];
  const inner = [[642, 250, 1], [704, 334], [758, 424], [786, 490, 1], [732, 530], [662, 548], [588, 534], [544, 500, 1], [578, 418], [614, 328]];
  const flesh = [[642, 254, 1], [700, 336], [748, 420], [770, 478, 1], [722, 508], [662, 522], [600, 512], [560, 488, 1], [590, 414], [620, 330]];
  let seeds = "";
  for (const [x, y, a] of [[642, 326, 0], [618, 382, 18], [676, 390, -22], [592, 444, 30], [650, 440, -4], [712, 446, -32], [624, 494, 14], [690, 492, -18]]) {
    seeds += pip(x, y, 34, 20, a);
  }
  const d = smooth(flesh);
  return [
    ink(smooth(outer.map(([x, y, c]) => [x + 14, y + 18, c])), INK.umbria),
    ink(smooth(outer), INK.verde),
    ink(smooth(inner), INK.brote),
    ink(d, INK.coral),
    inside(
      "sandia-flesh",
      d,
      ink(smooth(flesh.map(([x, y, c]) => [x - 6, y - 22, c])), INK.rojo) + ink(dots(r, 90, [540, 250, 790, 530], [1.8, 3.4]), INK.coral) + ink(dots(r, 40, [540, 250, 790, 530], [1.5, 2.4]), INK.rosa),
    ),
    ink(seeds, INK.key),
    ink(disc(r, 646, 360, 4) + disc(r, 668, 470, 4.5) + disc(r, 602, 470, 4), INK.cream),
  ].join("");
}
