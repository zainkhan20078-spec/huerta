// Naranja Navelina: turned so the navel that names it faces us, with its
// winged-petiole leaf behind, and a cut half showing the wheel of segments.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, leaf, oval, smooth, veins } from "../lib/shapes.mjs";

const art = {
  ground: INK.cobalto,
  draw(r) {
    const midrib = [[450, 66], [360, 22], [238, 34], [112, 130]];
    const half = (t) => 80 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.85))), 0.9) * (t > 0.08 ? 1 : 0.3);
    const blade = leaf(midrib, half, { wave: 2.5, waves: 4 });
    // the little wing on the petiole, which only citrus leaves have
    const wing = leaf([[462, 60], [440, 58], [418, 48]], (t) => 17 * Math.sin(Math.PI * t), { steps: 20 });

    const fruit = smooth(oval(505, 224, 214, 204, { count: 11, jitter: 0.008, r }));
    const lit = smooth(oval(472, 192, 206, 196, { count: 11, jitter: 0.008, r }));

    return [
      ink(brush([[466, 40], [500, 8], [548, -26]], [15, 11]), INK.siena),
      ink(blade.d, INK.hoja),
      ink(blade.halfD(1), INK.verde),
      ink(wing.d, INK.verde),
      ink(brush(midrib, [9, 2]), INK.lima),
      ink(veins(blade, half, { count: 5, width: 5.5, angle: 44, reach: 0.72 }), INK.lima, 'opacity="0.8"'),

      ink(fruit, INK.teja),
      inside(
        "orange",
        fruit,
        ink(lit, INK.naranja) +
          // pitted skin: dark pores towards the shade, paper ones where the light falls
          ink(dots(r, 560, [290, 20, 720, 430], [2.4, 4.4], (x, y) => Math.max(0, (x - 505) / 250 + (y - 224) / 290 - 0.08)), INK.teja) +
          ink(glint(r, 505, 224, 214, 204), INK.cream) +
          ink(dots(r, 130, [290, 20, 720, 430], [1.4, 2.4]), INK.oro),
      ),
      navel(r, 556, 108),

      cutHalf(r, 658, 450, 170),
    ].join("");
  },
};

export default art;

/** The navel: a puckered ring round a small second fruit, with creases running off it. */
function navel(r, x, y) {
  const creases = [-2.8, -0.7, 0.9, 2.3]
    .map((a) => brush([[x + Math.cos(a) * 18, y + Math.sin(a) * 15], [x + Math.cos(a + 0.2) * 27, y + Math.sin(a + 0.2) * 22], [x + Math.cos(a + 0.22) * 36, y + Math.sin(a + 0.22) * 29]], [7, 1.5], 8))
    .join("");
  return [
    ink(creases, INK.teja),
    ink(smooth(oval(x, y, 27, 21, { count: 10, rot: -18, jitter: 0.1, r })), INK.teja),
    ink(smooth(oval(x - 1, y - 1, 18, 13, { count: 9, rot: -18, jitter: 0.26, r })), INK.naranja),
    // the little folded fruit inside
    ink(brush([[x - 11, y + 1], [x - 3, y - 5], [x + 5, y], [x + 11, y - 3]], [6, 4], 16) + brush([[x - 4, y + 7], [x + 2, y + 2], [x + 9, y + 6]], [4, 3], 10), INK.ladrillo),
  ].join("");
}

/** The cut face, tipped a little towards us, with the rind of the dome under it. */
function cutHalf(r, cx, cy, R) {
  const squash = 0.9;
  const at = (a, f) => [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f * squash];
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * squash, { count: 12, jitter: 0.008, r }));

  let segments = "";
  let vesicles = "";
  const count = 10;
  for (let i = 0; i < count; i++) {
    const a0 = -1.9 + (i / count) * Math.PI * 2 + 0.035;
    const a1 = -1.9 + ((i + 1) / count) * Math.PI * 2 - 0.035;
    const mid = (a0 + a1) / 2;
    segments += smooth([[...at(mid, 0.13), 1], at(a0 + 0.02, 0.42), at(a0, 0.74), at(a0 + 0.07, 0.83), at(mid, 0.85), at(a1 - 0.07, 0.83), at(a1, 0.74), at(a1 - 0.02, 0.42)]);
    for (let k = 0; k < 4; k++) {
      const a = mid + (k - 1.5) * 0.09 + (r() - 0.5) * 0.04;
      const start = 0.34 + r() * 0.22;
      vesicles += brush([at(mid + (a - mid) * 0.5, start), at(a, start + 0.16), at(a, start + 0.3)], (t) => 1 + 8 * t * (1 - t * 0.35), 10);
    }
  }

  return [
    ink(ring(1.0, 16, 26), INK.teja),
    ink(ring(1.0), INK.naranja),
    ink(ring(0.91), INK.cream),
    ink(segments, INK.naranja),
    ink(vesicles, INK.oro),
    ink(smooth(oval(cx, cy, 17, 14, { count: 7, jitter: 0.1, r })), INK.cream),
  ].join("");
}
