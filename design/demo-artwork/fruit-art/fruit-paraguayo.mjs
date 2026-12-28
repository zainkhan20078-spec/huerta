// Paraguayo, the flat peach: a squat disc with a sunken eye in the middle, pale and
// downy with a rosy cheek. Cut through, its profile is pinched like a cushion button.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, oval, smooth, star } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, stroke, swell } from "../fruit-kit.mjs";

const art = {
  ground: INK.bosque,
  draw(r) {
    return [
      foliage([[690, 82], [722, 6], [792, -28], [884, -20]], pointed(46, 0.85), { side: 1, width: 5, angle: 36, fill: INK.hoja, shade: INK.verde }),
      foliage([[520, 112], [458, 44], [372, 32], [286, 74]], pointed(42, 0.85), { side: -1, width: 5, angle: 36, fill: INK.hoja, shade: INK.verde }),
      disc3q(r, 600, 196),
      profile(r, [668, 462], -7, 0.98),
    ].join("");
  },
};

export default art;

/** Seen a little from above: wide, low, and dimpled right through the middle. */
function disc3q(r, cx, cy) {
  const top = oval(0, 0, 208, 150, { count: 14, jitter: 0.02, r });
  const box = [cx - 210, cy - 150, cx + 210, cy + 160];
  const flush = (x, y) => Math.max(0, 1 - Math.hypot(x - cx - 96, (y - cy - 30) * 1.3) / 170);
  return [
    // the thickness of the fruit under its top
    ink(smooth(oval(cx + 8, cy + 36, 206, 146, { count: 14, jitter: 0.012, r })), INK.cuero),
    mould("paraguayo", top, { at: [cx, cy], shade: INK.arcilla, lit: INK.paja, f: 0.93, dx: -12, dy: -10 }, [
      ink(smooth(oval(cx + 108, cy + 24, 110, 106, { count: 15, jitter: 0.07, r })), INK.coral, 'opacity="0.9"'),
      ink(smooth(oval(cx + 138, cy + 34, 66, 76, { count: 13, jitter: 0.1, r })), INK.carmin, 'opacity="0.65"'),
      ink(dots(r, 280, box, [1.8, 3.8], (x, y) => flush(x, y) * (flush(x, y) < 0.5 ? 1 : 0)), INK.coral),
      ink(dots(r, 200, box, [1.5, 2.4]), INK.cream),
      // the seam running from the eye over the edge
      ink(swell([[cx - 8, cy - 4], [cx - 36, cy + 62], [cx - 34, cy + 156]], 14), INK.cuero),
      ink(swell([[cx + 8, cy + 4], [cx - 18, cy + 64], [cx - 18, cy + 150]], 6), INK.cream),
      // the dimple: a fold of shadow along its near lip, light on the far one, creases running in
      ink(swell([[cx - 84, cy - 12], [cx - 52, cy - 50], [cx - 4, cy - 62], [cx + 46, cy - 50], [cx + 76, cy - 18]], 22), INK.cuero),
      ink(swell([[cx - 66, cy - 4], [cx - 30, cy + 20], [cx + 6, cy + 24], [cx + 44, cy + 12], [cx + 62, cy - 4]], 10), INK.cream),
      ink([[[-28, -30], [-46, -20], [-58, -2]], [[-10, -8], [-18, 6], [-32, 14]], [[14, -8], [28, 4], [46, 6]], [[24, -32], [44, -34], [58, -26]]].map((fold) => swell(fold.map(([x, y]) => [cx + x, cy + y]), 7)).join(""), INK.cuero),
    ].join("")),
    ink(smooth(star(cx - 2, cy - 26, 5, 24, 11, 6, r)), INK.olivo),
    stroke([[cx - 2, cy - 28], [cx + 8, cy - 60], [cx + 30, cy - 80]], [19, 14], INK.nogal),
  ].join("");
}

function profile(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const shape = [
    [-164, -4], [-140, -64], [-86, -84], [-36, -64], [0, -40], [36, -64], [86, -84], [140, -64], [164, -4], [142, 56],
    [86, 80], [36, 60], [0, 38], [-36, 60], [-86, 80], [-142, 56],
  ];
  return [
    drop(shape, at, rot, scale, INK.siena, 10, 18),
    ink(P.d(shape), INK.paja),
    ink(P.d(oval(122, 4, 34, 60, { count: 11, r })), INK.coral),
    ink(P.d(shape.map(([x, y]) => [x * 0.91, y * 0.86])), INK.paper),
    ink(P.d(oval(0, 0, 70, 34, { count: 12, jitter: 0.12, r })), INK.rosa),
    ink(P.d(oval(0, 0, 36, 26, { count: 11, jitter: 0.05, r })), INK.siena),
    ink(swell(P([[-24, -4], [-4, 6], [24, 0]]), 6) + swell(P([[-16, -14], [2, -10], [18, -14]]), 4), INK.nogal),
    ink(disc(r, ...P.point(-13, -11), 5), INK.canela),
    ink(swell(P([[0, -36], [0, -30], [0, -24]]), 6) + swell(P([[0, 24], [0, 30], [0, 36]]), 6), INK.siena),
  ].join("");
}
