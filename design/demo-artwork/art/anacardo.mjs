// Anacardo: the curved cream kernels, under the cashew fruit that carries its nut
// outside. No other nut grows like that.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, place, smooth } from "../lib/shapes.mjs";

// a tight crescent, fatter at one end than the other
const KERNEL = [[-88, 40], [-96, 0], [-70, -46], [-22, -72], [36, -70], [82, -42], [102, 4], [96, 44], [70, 60], [44, 42], [42, 10], [18, -10], [-16, -12], [-40, 6], [-46, 40], [-64, 58]];

const art = {
  ground: INK.violeta,
  draw(r) {
    const kernels = [[482, 302, 34, 1.04], [612, 386, -156, 1.14], [748, 316, 72, 0.98], [722, 484, 8, 1.06], [520, 466, 118, 0.86], [392, 168, -40, 0.88]];
    return [
      foliage([[640, 40], [560, -10], [460, 6], [392, 74]], pointed(58, 0.9), { side: 1, width: 5 }),
      fruit(r),
      ...kernels.map(([x, y, rot, s], i) => kernel(r, i, [x, y], rot, s)),
    ].join("");
  },
};

export default art;

function fruit(r) {
  const body = smooth([[636, 36], [678, 24], [708, 46], [748, 108], [778, 166], [756, 222], [700, 240], [652, 222], [618, 232], [574, 208], [568, 152], [596, 90]]);
  const nut = smooth([[626, 232], [660, 228], [700, 236], [724, 266], [712, 300], [674, 316], [640, 306], [626, 282], [644, 266], [636, 250]]);
  return [
    ink(brush([[656, 34], [664, -2], [690, -30]], [18, 14]), INK.nogal),
    ink(body, INK.carmin),
    inside("apple", body, ink(smooth([[640, 40], [690, 36], [736, 120], [746, 196], [696, 222], [632, 214], [588, 196], [584, 140], [606, 88]]), INK.rojo) + ink(smooth([[640, 44], [676, 40], [688, 120], [664, 196], [612, 196], [592, 150], [608, 90]]), INK.naranja) + ink(smooth([[642, 50], [660, 48], [658, 110], [636, 168], [608, 172], [604, 130], [618, 86]]), INK.oro) + ink(glint(r, 672, 130, 92, 108, { from: 170, to: 250, count: 40, size: 3.8 }), INK.paja)),
    // the nut hangs below, in its grey shell
    ink(nut, INK.olivo),
    inside("shell", nut, ink(smooth([[640, 240], [696, 244], [708, 270], [696, 292], [668, 296], [656, 262]]), INK.salvia) + ink(dots(r, 30, [626, 228, 724, 316], [1.8, 3]), INK.verde)),
  ].join("");
}

function kernel(r, i, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(KERNEL));
  return [
    ink(smooth(P(KERNEL.map(([x, y]) => [x + 9, y + 15]))), INK.key, 'opacity="0.38"'),
    ink(body, INK.canela),
    inside(
      `cashew${i}`,
      body,
      ink(smooth(P(KERNEL.map(([x, y]) => [x * 0.93 - 7, y * 0.93 - 8]))), INK.paja) +
        ink(smooth(P([[-84, -4], [-62, -40], [-20, -62], [30, -60], [70, -38], [56, -30], [24, -46], [-18, -46], [-54, -26], [-72, 2]])), INK.cream) +
        ink(dots(r, 40, [at[0] - 110, at[1] - 90, at[0] + 110, at[1] + 90], [1.6, 3], (x, y) => Math.max(0.1, (y - at[1]) / 70)), INK.cuero),
    ),
    // the seam round its back, where the two halves meet
    ink(brush(P([[-74, 30], [-66, -12], [-30, -40], [20, -42], [58, -20], [72, 20], [72, 42]]), (t) => 7 * Math.sin(Math.PI * t), 30), INK.canela),
  ].join("");
}
