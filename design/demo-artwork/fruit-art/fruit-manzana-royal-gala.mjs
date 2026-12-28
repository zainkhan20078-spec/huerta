// Manzana Royal Gala: small, narrowing to a knobbed base, finely striped orange-red
// over cream yellow. Shown as a fan of wedges beside two whole ones.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, glint, oval } from "../lib/shapes.mjs";
import { drop, frame, mould, pip, shrink, stripes, stroke, swell } from "../fruit-kit.mjs";

const BODY = [
  [0, -140], [62, -178], [132, -164], [172, -104], [178, -14], [154, 72], [114, 142], [68, 184], [24, 170], [-10, 190],
  [-58, 180], [-104, 146], [-146, 80], [-172, -4], [-172, -96], [-134, -160], [-60, -180],
];

// a sixth of an apple lying on its side: the skin arc above, the straight cut below
const WEDGE = [[-132, 6, 1], [-106, -46], [-52, -84], [0, -94], [52, -84], [106, -46], [132, 6, 1], [66, 20], [0, 24], [-66, 20]];

const art = {
  ground: INK.indigo,
  draw(r) {
    return [
      apple(r, "back", [690, 156], 13, 0.84),
      foliage([[566, 60], [640, 6], [722, -12], [806, 20]], pointed(44, 0.85), { side: 1, width: 5 }),
      apple(r, "front", [470, 200], -9, 0.98),
      wedge(r, [604, 468], -27, 1.08),
      wedge(r, [716, 498], 13, 1.08),
    ].join("");
  },
};

export default art;

function apple(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const box = [at[0] - 190 * scale, at[1] - 190 * scale, at[0] + 190 * scale, at[1] + 190 * scale];
  return [
    mould(`gala-${id}`, BODY, { at, rot, scale, shade: INK.teja, lit: INK.paja, f: 0.93 }, [
      // the flushed cheek, still streaked with the yellow under it
      ink(P.d(oval(58, -30, 138, 160, { count: 13, jitter: 0.1, r })), INK.coral, 'opacity="0.85"'),
      ink(stripes(r, P, { count: 34, rx: 172, top: -166, bottom: 184, width: [4, 9], span: [0.25, 0.8] }), INK.rojo),
      ink(stripes(r, P, { count: 16, rx: 160, top: -166, bottom: 184, width: [4, 7], span: [0.2, 0.6] }), INK.teja),
      ink(dots(r, 80, box, [1.8, 3]), INK.paja),
      ink(glint(r, at[0], at[1], 172 * scale, 170 * scale, { from: 188, to: 262, at: 0.77, count: 56, rot }), INK.paper),
      ink(P.d([[-52, -178], [-18, -146], [24, -146], [58, -180], [18, -164], [-14, -166]]), INK.teja),
    ].join("")),
    stroke(P([[0, -148], [-4, -198], [8, -238]]), [13 * scale, 9 * scale], INK.nogal),
  ].join("");
}

function wedge(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const face = shrink(WEDGE, 0.87, 0.82).map(([x, y, c]) => [x, y + 3, c]);
  return [
    drop(WEDGE, at, rot, scale, INK.granate, 10, 16),
    ink(P.d(WEDGE), INK.rojo),
    ink(swell(P([[-100, -40], [-52, -76], [0, -87], [54, -74], [98, -40]]), 5), INK.paja),
    ink(P.d(face), INK.cream),
    // the seed pocket along the cut edge, with its two pips
    ink(P.d([[-62, 17, 1], [-34, -28], [2, -42], [38, -26], [64, 17, 1], [0, 21]]), INK.arcilla),
    ink(P.d([[-44, 16, 1], [-22, -18], [2, -28], [26, -16], [46, 16, 1], [0, 19]]), INK.brote),
    ink(pip(...P.point(-17, -2), 40 * scale, 21 * scale, rot + 58) + pip(...P.point(21, -2), 40 * scale, 21 * scale, rot - 58), INK.nogal),
  ].join("");
}
