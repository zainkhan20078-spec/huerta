// Tomate Rama: five round tomatoes still on their truss, which is what is sold and what tells it
// from a loose tomato. The stem runs down the middle, each hangs from a jointed stalk under a
// long curled calyx, and the last one on the branch is a shade less ripe.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { calyx, plated, stalk } from "../veg-lib.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    // [centre x, y, radius, where the stalk joins, shade, skin]
    const fruit = [
      [468, 184, 100, [506, 104], INK.granate, INK.rojo],
      [722, 188, 100, [692, 108], INK.granate, INK.rojo],
      [502, 362, 96, [540, 290], INK.granate, INK.rojo],
      [710, 360, 102, [674, 282], INK.granate, INK.rojo],
      [608, 500, 90, [612, 426], INK.ladrillo, INK.naranja],
    ];
    // [node on the main stem, knee, calyx]
    const pedicels = [
      [[628, 116], [566, 64], [506, 104]],
      [[642, 100], [696, 62], [692, 108]],
      [[606, 240], [568, 236], [540, 290]],
      [[606, 250], [656, 232], [674, 282]],
      [[598, 366], [628, 388], [612, 426]],
    ];
    return [
      ...fruit.map((f, i) => tomato(r, i, ...f)),
      // the truss stem lies over the fruit, thickest where it was cut
      stalk([[862, -34], [736, 36], [636, 108], [604, 226], [604, 320], [598, 372]], [36, 18]),
      ...pedicels.map(([node, knee, end]) => stalk([node, knee, end], [18, 14]) + ink(smooth(oval(knee[0], knee[1], 13, 12, { count: 6, r })), INK.hoja) + ink(smooth(oval(knee[0] - 3, knee[1] - 3, 5, 4, { count: 6, r })), INK.lima)),
      ...fruit.map(([, , , at], i) => calyx(r, at, { count: 6, length: i === 4 ? 56 : 70, width: 17, rot: -90 + i * 17, squash: 0.62 })),
      // the dry tip where the next flower never set
      calyx(r, [596, 376], { count: 4, length: 30, width: 9, rot: 150, fill: INK.olivo, rib: null }),
    ].join("");
  },
};

export default art;

function tomato(r, i, cx, cy, R, [sx, sy], shade, skin) {
  const body = smooth(oval(cx, cy, R * 1.04, R * 0.98, { count: 11, jitter: 0.012, r }));
  const lit = smooth(oval(cx - R * 0.15, cy - R * 0.14, R * 0.99, R * 0.92, { count: 11, jitter: 0.012, r }));
  const box = [cx - R, cy - R, cx + R, cy + R];
  return plated(
    `rama-${i}`,
    body,
    shade,
    ink(lit, skin) +
      ink(dots(r, 46, box, [1.8, 3.4], (x, y) => Math.max(0, (x - cx) / R + (y - cy) / R - 0.1)), shade) +
      ink(glint(r, cx, cy, R * 1.04, R * 0.98, { from: 176, to: 254, at: 0.74, count: 36, size: 4.8 }), INK.rosa) +
      // the hollow round the stalk
      ink(smooth(oval(sx, sy + 8, R * 0.34, R * 0.2, { count: 9, jitter: 0.14, r })), shade, 'opacity="0.85"'),
  );
}
