// Avellana tostada: still shown with its ruffled green husk on the twig, then in
// shell and toasted, with flecks of skin left on.
import { foliage } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";

const NUT = [[0, -66, 1], [30, -52], [58, -20], [64, 16], [48, 46], [18, 60], [-18, 60], [-48, 46], [-64, 16], [-58, -20], [-30, -52]];

const art = {
  ground: INK.violeta,
  draw(r) {
    // hazel leaves are broad, round and toothed, with a short sharp tip
    const hazel = (t) => 96 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.62))), 0.6);
    return [
      ink(brush([[840, -10], [722, 74], [640, 108], [556, 124]], [24, 9]), INK.nogal),
      foliage([[640, 100], [574, 30], [492, 10], [404, 28]], hazel, { side: -1, teeth: 7, toothCount: 17, width: 6, mid: [11, 2] }),
      shell(r, "h1", [636, 214], 22, 1.0),
      shell(r, "h2", [736, 196], -24, 0.92),
      husk([636, 190], 4),
      husk([740, 168], -28),
      shell(r, "s1", [468, 250], -34, 1.1),
      toasted(r, "t1", [560, 366], 18, 1.12),
      toasted(r, "t2", [700, 330], -20, 1.02),
      shell(r, "s2", [748, 452], 40, 1.06),
      toasted(r, "t3", [628, 488], 66, 1.0),
    ].join("");
  },
};

export default art;

function shell(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(NUT));
  return [
    ink(smooth(P(NUT.map(([x, y, c]) => [x + 10, y + 15, c]))), INK.key, 'opacity="0.3"'),
    ink(body, INK.siena),
    inside(
      `shell-${id}`,
      body,
      ink(smooth(P(NUT.map(([x, y, c]) => [x * 0.9 - 9, y * 0.9 - 8, c]))), INK.cuero) +
        ink([-36, -12, 14, 38].map((x) => brush(P([[x * 0.1, -60], [x, -10], [x * 0.9, 44]]), (t) => 5 * Math.sin(Math.PI * t), 16)).join(""), INK.siena) +
        // the pale scar where it sat in the husk
        ink(smooth(P([[-70, 36], [-30, 22], [0, 30], [30, 22], [70, 36], [50, 80], [-50, 80]])), INK.arcilla),
    ),
  ].join("");
}

/** A torn, leafy cup round the top of a nut. */
function husk([x, y], rot) {
  const P = (pts) => place(pts, [x, y], rot);
  return (
    ink(smooth(P([[-66, 6], [-88, -30, 1], [-52, -34], [-64, -86, 1], [-24, -58], [-12, -104, 1], [10, -60], [44, -96, 1], [42, -52], [82, -62, 1], [62, -26], [92, -2, 1], [56, -2], [34, -28], [8, -2], [-14, -30], [-40, 2]]), { k: 0.1 }), INK.hoja) +
    ink(brush(P([[-40, -24], [-52, -58]]), [6, 1], 6) + brush(P([[-6, -38], [-10, -78]]), [6, 1], 6) + brush(P([[30, -36], [40, -72]]), [6, 1], 6) + brush(P([[54, -20], [70, -44]]), [5, 1], 6), INK.lima)
  );
}

function toasted(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(NUT));
  const patch = (x, y, rx, ry) => smooth(P(oval(x, y, rx, ry, { count: 11, jitter: 0.3, r })));
  return [
    ink(smooth(P(NUT.map(([x, y, c]) => [x + 10, y + 15, c]))), INK.key, 'opacity="0.3"'),
    ink(body, INK.canela),
    inside(
      `toast-${id}`,
      body,
      ink(smooth(P(NUT.map(([x, y, c]) => [x * 0.9 - 9, y * 0.9 - 8, c]))), INK.paja) +
        ink(patch(-28, 30, 26, 16) + patch(32, -18, 15, 24), INK.cuero) +
        ink(dots(r, 46, [at[0] - 70, at[1] - 70, at[0] + 70, at[1] + 70], [1.8, 3.6]), INK.siena),
    ),
  ].join("");
}
