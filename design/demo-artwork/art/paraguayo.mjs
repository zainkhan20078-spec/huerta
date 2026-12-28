// Paraguayo, the flat peach, seen side on: far wider than it is tall, sunk at the
// crown and foot. Whole and cut, the pinched waist is what names it.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, oval } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, stroke, swell } from "../lib/fruit.mjs";

// seen from the side and a touch above: wide, low, dipping in the middle of top and foot
const SIDE = [
  [-216, 6], [-200, -48], [-154, -86], [-94, -100], [-44, -90], [0, -74], [44, -90], [94, -100], [154, -86], [200, -48],
  [216, 6], [194, 58], [142, 88], [72, 98], [30, 90], [0, 82], [-30, 90], [-72, 98], [-142, 88], [-194, 58],
];

const art = {
  ground: INK.violeta,
  draw(r) {
    const leaf = (midrib, width, side) => foliage(midrib, pointed(width, 0.85), { side, width: 5, angle: 36, fill: INK.hoja, shade: INK.verde });
    return [
      leaf([[560, 130], [486, 50], [388, 34], [296, 80]], 44, -1),
      leaf([[584, 128], [636, 40], [714, 4], [820, 8]], 44, 1),
      peach(r, [562, 228], -6, 1.08),
      cut(r, [662, 462], -6, 1.02),
    ].join("");
  },
};

export default art;

function peach(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const box = [at[0] - 240 * scale, at[1] - 130 * scale, at[0] + 240 * scale, at[1] + 130 * scale];
  const [bx, by] = P.point(118, 22);
  const flush = (x, y) => Math.max(0, 1 - Math.hypot(x - bx, (y - by) * 1.3) / (150 * scale));
  return [
    drop(SIDE, at, rot, scale, INK.umbria, 10, 16),
    mould("paraguayo", SIDE, { at, rot, scale, shade: INK.cuero, lit: INK.paja, f: 0.93, dx: -12, dy: -11 }, [
      // one rosy cheek, breaking into freckles
      ink(P.d(oval(122, 30, 70, 54, { count: 15, rot: -14, jitter: 0.12, r })), INK.coral, 'opacity="0.9"'),
      ink(P.d(oval(140, 38, 38, 32, { count: 11, rot: -14, jitter: 0.14, r })), INK.carmin, 'opacity="0.65"'),
      ink(dots(r, 260, box, [1.8, 3.8], (x, y) => flush(x, y) * (flush(x, y) < 0.66 ? 1 : 0)), INK.coral),
      ink(dots(r, 70, box, [2, 3.6], (x, y) => Math.max(0, 1 - Math.hypot(x - at[0] + 130 * scale, y - at[1] - 34 * scale) / (80 * scale))), INK.rosa),
      // down on the skin
      ink(dots(r, 160, box, [1.5, 2.3]), INK.cream),
      // the sunken crown: the far wall of the hollow in shade, its near lip in the light
      ink(P.d([[-86, -90], [-40, -82], [0, -70], [40, -82], [86, -90], [66, -58], [28, -36], [0, -32], [-28, -36], [-66, -58]]), INK.cuero),
      ink(P.d([[-44, -70], [0, -62], [44, -70], [24, -52], [0, -48], [-24, -52]]), INK.ocre),
      ink(swell(P([[-74, -54], [-36, -28], [0, -22], [36, -28], [74, -54]]), 9), INK.cream),
      // the seam down the front to the foot
      ink(swell(P([[-2, -26], [-16, 6], [-16, 34]]), 8), INK.cuero),
    ].join("")),
    stroke(P([[0, -54], [4, -92], [24, -124]]), [20 * scale, 13 * scale], INK.nogal),
    ink(disc(r, ...P.point(0, -54), 18 * scale, 9 * scale, { rot }), INK.olivo),
  ].join("");
}

/** Cut down through both dents: white flesh round a small flat stone. */
function cut(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const shape = [
    [-166, 0], [-146, -58], [-98, -80], [-50, -68], [-14, -34], [0, -26, 1], [14, -34], [50, -68], [98, -80], [146, -58],
    [166, 0], [144, 54], [96, 78], [50, 66], [14, 40], [0, 32, 1], [-14, 40], [-50, 66], [-96, 78], [-144, 54],
  ];
  return [
    drop(shape, at, rot, scale, INK.siena, 10, 17),
    ink(P.d(shape), INK.paja),
    ink(P.d(oval(132, 0, 30, 50, { count: 11, r })), INK.coral),
    ink(P.d(shape.map(([x, y, c]) => [x * 0.9, y * 0.83, c])), INK.paper),
    ink(P.d(oval(0, 3, 62, 27, { count: 12, jitter: 0.12, r })), INK.rosa),
    ink(P.d(oval(0, 3, 32, 19, { count: 11, jitter: 0.05, r })), INK.siena),
    ink(swell(P([[-22, 0], [-4, 9], [22, 3]]), 6) + swell(P([[-14, -7], [2, -4], [16, -7]]), 4), INK.nogal),
    ink(disc(r, ...P.point(-11, -5), 4.5), INK.canela),
  ].join("");
}
