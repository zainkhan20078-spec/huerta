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
      ink(smooth(oval(cx + 100, cy + 26, 96, 100, { count: 15, jitter: 0.2, r })), INK.coral),
      ink(smooth(oval(cx + 130, cy + 34, 54, 72, { count: 13, jitter: 0.26, r })), INK.carmin, 'opacity="0.85"'),
      ink(dots(r, 90, box, [2, 3.6], (x, y) => Math.max(0, 1 - Math.hypot(x - cx + 112, (y - cy - 56) * 1.3) / 80)), INK.rosa),
      ink(dots(r, 320, box, [1.8, 3.8], (x, y) => flush(x, y) * (flush(x, y) < 0.62 ? 1 : 0.2)), INK.coral),
      ink(dots(r, 200, box, [1.5, 2.4]), INK.cream),
      // the seam running from the eye over the edge
      ink(swell([[cx - 8, cy - 4], [cx - 36, cy + 62], [cx - 34, cy + 156]], 14), INK.cuero),
      ink(swell([[cx + 8, cy + 4], [cx - 18, cy + 64], [cx - 18, cy + 150]], 6), INK.cream),
      // the sunken eye: shaded near wall, lit far wall
      ink(smooth(oval(cx - 4, cy - 26, 78, 46, { count: 13, jitter: 0.06, r })), INK.cuero),
      ink(smooth(oval(cx + 4, cy - 18, 62, 34, { count: 12, jitter: 0.06, r })), INK.arcilla),
      ink(smooth(star(cx - 4, cy - 28, 7, 34, 17, 6, r)), INK.siena),
    ].join("")),
    stroke([[cx - 4, cy - 28], [cx + 6, cy - 62], [cx + 28, cy - 82]], [19, 14], INK.nogal),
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
