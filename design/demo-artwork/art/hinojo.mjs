// Hinojo: a fat white bulb of overlapping ribbed bases, cut green stalks, and
// fronds as fine as hair.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.ladrillo,
  draw(r) {
    const stalks = [
      [[570, 340], [490, 222], [430, 120]],
      [[612, 318], [584, 170], [548, 60]],
      [[668, 318], [690, 170], [700, 44]],
      [[706, 340], [770, 232], [806, 130]],
    ];
    const layer = (id, pts, fill, side, ribs) => {
      const d = smooth(pts);
      return ink(smooth(pts.map(([x, y, c]) => [x + side * 7, y - 3, c])), INK.olivo) + ink(d, fill) + inside(id, d, ink(ribs.map((line) => brush(line, (t) => 13 * Math.sin(Math.PI * t), 24)).join(""), INK.brote));
    };
    return [
      ...stalks.map((s) => fronds(r, s)),
      ...stalks.map((s, i) => {
        const width = (t) => 56 - t * 22;
        const d = brush(s, width, 40);
        return ink(d, INK.lima) + inside(`fstalk${i}`, d, ink(brush(s.map(([x, y]) => [x + 16, y]), (t) => width(t) * 0.4, 30), INK.olivo) + ink(brush(s.map(([x, y]) => [x - 11, y]), () => 6, 30), INK.brote));
      }),
      layer("back-l", [[566, 318], [500, 346], [456, 420], [478, 510], [558, 560], [640, 566], [620, 380]], INK.cream, -1, [[[560, 344], [494, 410], [508, 500]]]),
      layer("back-r", [[716, 318], [778, 346], [822, 424], [798, 514], [722, 562], [640, 566], [662, 380]], INK.cream, 1, [[[722, 346], [790, 414], [774, 500]]]),
      layer("front", [[642, 296], [578, 334], [528, 424], [540, 522], [592, 576], [642, 586], [692, 576], [744, 522], [756, 424], [706, 334]], INK.paper, 1, [[[626, 318], [578, 420], [594, 556]], [[660, 318], [710, 420], [690, 556]], [[642, 340], [640, 450], [642, 566]]]),
      // trimmed root plate
      ink(smooth([[588, 570], [642, 586], [696, 570], [680, 600], [642, 610], [604, 600]]), INK.canela),
      ink(brush([[606, 590], [642, 598], [678, 590]], () => 6, 20), INK.cuero),
    ].join("");
  },
};

export default art;

/** Threads splitting into finer threads. */
function fronds(r, stalk) {
  const [tx, ty] = stalk[2];
  const [mx, my] = stalk[1];
  const heading = Math.atan2(ty - my, tx - mx);
  let dark = "";
  let light = "";
  for (let i = 0; i < 17; i++) {
    const a = heading + (r() - 0.5) * 2.4;
    const len = 76 + r() * 66;
    const sag = (r() - 0.5) * 0.5;
    const line = [[tx, ty], [tx + Math.cos(a) * len * 0.55, ty + Math.sin(a) * len * 0.55], [tx + Math.cos(a + sag) * len, ty + Math.sin(a + sag) * len]];
    let d = brush(line, [5.5, 2], 12);
    for (const p of spine(line, 6).slice(2)) {
      for (const side of [1, -1]) {
        const b = Math.atan2(p.ty, p.tx) + side * (0.5 + r() * 0.3);
        d += brush([[p.x, p.y], [p.x + Math.cos(b) * (22 + r() * 20), p.y + Math.sin(b) * (22 + r() * 20)]], [3.8, 1.4], 3);
      }
    }
    if (i % 2) dark += d;
    else light += d;
  }
  return ink(dark, INK.bosque) + ink(light, INK.verde);
}
