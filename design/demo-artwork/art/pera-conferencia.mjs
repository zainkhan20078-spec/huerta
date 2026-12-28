// Pera Conferencia: long narrow neck, olive-gold skin netted with cinnamon russet,
// a long thin stalk and the dried calyx at the base.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth, star } from "../lib/shapes.mjs";

// Outline around the base point (0,0); the neck goes up.
const BODY = [
  [0, -470], [30, -458], [46, -420], [52, -368], [60, -308], [80, -246], [112, -188], [132, -122],
  [125, -58], [93, -14], [46, 6], [2, -4], [-40, 4], [-92, -18], [-126, -68], [-130, -134],
  [-104, -198], [-70, -254], [-52, -318], [-48, -386], [-38, -440], [-22, -464],
];

const art = {
  ground: INK.petroleo,
  draw(r) {
    // one behind, small and upright; the big one leans, its full belly clear of the price card
    return [
      pear(r, "back", [396, 296], -6, 0.56, INK.oliva, INK.aceite),
      foliage([[512, 58], [590, 6], [700, 18], [780, 138]], pointed(76, 0.72), { side: 1, teeth: 2.6, toothCount: 26, width: 5, angle: 46 }),
      pear(r, "front", [668, 488], -22, 1.02, INK.pera, INK.oliva),
    ].join("");
  },
};

export default art;

function pear(r, id, at, rot, scale, skin, shade) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(BODY));
  const lit = smooth(P(BODY.map(([x, y]) => [x * 0.9 - 24, y - 10])));
  const local = (x, y) => P([[x, y]])[0];
  const box = [at[0] - 330 * scale, at[1] - 500 * scale, at[0] + 200 * scale, at[1] + 40];

  // Russet is a netted freckling, not a patch of paint: ragged islands that
  // break up into dots at their edges.
  const spots = [
    { at: local(6, -22), reach: 112 * scale },
    { at: local(-4, -452), reach: 82 * scale },
    { at: local(96, -128), reach: 72 * scale },
  ];
  const near = (x, y, tight = 1) => Math.max(...spots.map((s) => 1 - Math.hypot(x - s.at[0], y - s.at[1]) / (s.reach * tight)));
  const island = (x, y, rx, ry) => smooth(P(oval(x, y, rx, ry, { count: 19, jitter: 0.34, r })));

  const stem = P([[0, -460], [-2, -502], [-20, -540], [-42, -562]]);
  const eye = local(2, -8);

  return [
    ink(body, shade),
    inside(
      `pear-${id}`,
      body,
      ink(lit, skin) +
        ink(island(2, -12, 62, 36) + island(-2, -456, 38, 26) + island(92, -122, 24, 42), INK.cuero) +
        ink(dots(r, 620, box, [2.2, 5.2], (x, y) => Math.pow(Math.max(0, near(x, y)), 0.8)), INK.cuero) +
        ink(dots(r, 250, box, [1.8, 3.4], (x, y) => 0.14 + Math.max(0, near(x, y, 0.8))), INK.siena) +
        ink(dots(r, 120, box, [1.6, 2.8], (x, y) => 1 - Math.max(0, near(x, y))), INK.brote),
    ),
    ink(brush(stem, [18 * scale, 10 * scale]), INK.siena),
    ink(smooth(oval(stem[3][0] - 2, stem[3][1] - 2, 10 * scale, 8 * scale, { count: 6, r })), INK.siena),
    ink(smooth(star(eye[0], eye[1], 5, 19 * scale, 9 * scale, -90 + rot, r)), INK.siena),
    ink(smooth(oval(eye[0], eye[1], 6 * scale, 5 * scale, { count: 6, r })), INK.key),
  ].join("");
}
