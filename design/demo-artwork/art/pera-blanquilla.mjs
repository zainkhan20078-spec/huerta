// Pera Blanquilla: a small, pale, whitish-green pear, round below and short in the
// neck, on a long thin stalk. A slice across shows the juicy white flesh.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, glint, oval, smooth, star } from "../lib/shapes.mjs";
import { disc, frame, mould, pip, polar, stroke } from "../lib/fruit.mjs";

const BODY = [
  [0, -292], [26, -284], [40, -258], [46, -220], [60, -184], [94, -148], [118, -104], [120, -56], [96, -20], [54, 0],
  [12, 5], [-28, 7], [-76, -5], [-110, -40], [-122, -90], [-110, -138], [-76, -176], [-48, -208], [-40, -240], [-36, -268],
  [-24, -284],
];

const art = {
  ground: INK.siena,
  draw(r) {
    const at = [588, 408];
    const rot = 7;
    const P = frame(at, rot, 1.11);
    const calyx = P.point(6, -6);

    return [
      foliage([[596, 92], [660, 30], [738, 30], [816, 90]], pointed(54, 0.75), { side: 1, width: 5 }),
      mould("blanquilla", BODY, { at, rot, scale: 1.11, shade: INK.lima, lit: INK.brote, f: 0.91 }, [
        ink(dots(r, 120, [430, 90, 740, 400], [1.6, 3]), INK.lima),
        ink(dots(r, 46, [430, 90, 740, 400], [1.6, 2.6]), INK.oliva),
        ink(glint(r, at[0] - 4, at[1] - 100, 118, 108, { from: 176, to: 258, at: 0.74, count: 46 }), INK.paper),
      ].join("")),
      stroke(P([[0, -288], [-4, -326], [10, -362], [36, -384]]), [14, 10], INK.nogal),
      ink(disc(r, ...P.point(36, -384), 9, 8), INK.nogal),
      ink(smooth(star(calyx[0], calyx[1], 5, 14, 7, -96, r)), INK.siena),
      wheel(r, 708, 468, 104),
    ].join("");
  },
};

export default art;

/** A slice across: thin pale skin, white flesh and a small five-pointed core. */
function wheel(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.94, { count: 12, jitter: 0.015, r }));
  const at = polar(cx, cy, R, R * 0.94);
  let core = "";
  let seeds = "";
  let grit = "";
  for (let i = 0; i < 5; i++) {
    const a = -78 + i * 72;
    core += smooth([[...at(a, 0.04), 1], at(a - 26, 0.22), [...at(a, 0.45), 1], at(a + 26, 0.22)]);
    seeds += pip(...at(a, 0.25), R * 0.22, R * 0.11, a - 90);
    grit += disc(r, ...at(a + 36, 0.36), 4) + disc(r, ...at(a + 24, 0.44), 3.2) + disc(r, ...at(a + 50, 0.42), 3.2);
  }
  return [
    ink(ring(1, 11, 17), INK.oliva),
    ink(ring(1), INK.lima),
    ink(ring(0.9), INK.cream),
    ink(ring(0.62), INK.paper),
    ink(core, INK.brote),
    ink(seeds, INK.nogal),
    ink(grit, INK.arcilla),
    ink(disc(r, cx, cy, 7), INK.oliva),
  ].join("");
}
