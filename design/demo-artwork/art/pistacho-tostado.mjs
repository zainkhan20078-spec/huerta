// Pistacho: the pale shell gaping at one end on a green and purple kernel. Only
// the pistachio opens like that.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    const nuts = [[452, 128, -48, 0.94], [650, 94, 16, 1.0], [768, 232, 64, 0.94], [562, 262, -14, 1.3], [730, 436, -38, 1.12], [520, 442, 34, 0.98]];
    return nuts.map(([x, y, rot, s], i) => nut(r, i, [x, y], rot, s)).join("");
  },
};

export default art;

function nut(r, i, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const whole = [[0, -112, 1], [36, -88], [62, -36], [68, 24], [50, 74], [16, 98], [-16, 98], [-50, 74], [-68, 24], [-62, -36], [-36, -88]];
  const kernel = smooth(P([[0, -100], [34, -70], [44, -16], [34, 36], [0, 56], [-32, 36], [-42, -16], [-30, -72]]));
  // the two valves part from the tip downwards
  const valve = (s) => [[s * 14, -108, 1], [s * 44, -80], [s * 68, -20], [s * 68, 34], [s * 46, 78], [s * 14, 98], [0, 88, 1], [s * 6, 62], [s * 22, 24], [s * 27, -28], [s * 22, -72]];
  const shade = smooth(P(whole.map(([x, y, c]) => [x + 9, y + 16, c])));
  return [
    ink(shade, INK.key, 'opacity="0.4"'),
    ink(smooth(P(whole.map(([x, y, c]) => [x * 0.8, y * 0.84, c]))), INK.vino),
    ink(kernel, INK.oliva),
    inside(
      `kern${i}`,
      kernel,
      ink(smooth(P([[-6, -96], [20, -60], [16, -4], [-6, 40], [-30, 24], [-36, -30]])), INK.lima) + ink(smooth(P([[10, -108], [44, -70], [48, -26], [26, -34], [12, -66]])), INK.violeta) + ink(dots(r, 24, [at[0] - 40, at[1] - 90, at[0] + 40, at[1] + 40], [2, 3.6]), INK.aceite),
    ),
    ...[-1, 1].map((s) => {
      const d = smooth(P(valve(s)), { k: 0.14 });
      return ink(d, INK.arcilla) + inside(`valve${i}${s > 0 ? "r" : "l"}`, d, ink(smooth(P(valve(s).map(([x, y, c]) => [x * 0.92 + (s < 0 ? -5 : -2), y * 0.94 - 8, c]))), s < 0 ? INK.cream : INK.paja) + ink(brush(P([[s * 46, -58], [s * 54, 4], [s * 40, 54]]), (t) => 6 * Math.sin(Math.PI * t), 20), INK.arcilla));
    }),
    ink(brush(P([[-12, 92], [0, 100], [12, 92]]), () => 7, 10), INK.canela),
  ].join("");
}
