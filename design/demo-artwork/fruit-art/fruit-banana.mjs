// Banana: long, gently curved and plain lemon yellow with green at both ends, where the
// Canary plátano is short, hooked and freckled. One stands half peeled.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, poly, smooth, spine } from "../lib/shapes.mjs";
import { stroke, swell } from "../fruit-kit.mjs";

const art = {
  ground: INK.cobalto,
  draw(r) {
    return `<g transform="translate(-88 0)">${whole(r)}${peeled(r)}</g>`;
  },
};

export default art;

/** A round bar along `points`; band(a, b) is the strip between two positions across it, -1 to 1. */
function bar(points, half) {
  const line = spine(points, 64);
  const at = (f) => line.map((p) => [p.x - p.ty * half(p.t) * f, p.y + p.tx * half(p.t) * f]);
  return { line, body: poly([...at(1), ...at(-1).reverse()]), band: (a, b) => poly([...at(a), ...at(b).reverse()]) };
}

/** The uncut one behind, from green neck to dark tip. */
function whole(r) {
  const half = (t) => 57 * Math.min(1, 0.34 + t * 3.4) * Math.min(1, 0.26 + (1 - t) * 3.2);
  const b = bar([[852, 420], [808, 258], [702, 122], [520, 62]], half);
  return [
    ink(b.body, INK.ocre),
    inside(
      "banana-behind",
      b.body,
      ink(b.band(-1, 0.45), INK.oro) +
        ink(b.band(-1, -0.2), INK.limon) +
        ink(dots(r, 12, [520, 40, 840, 380], [2, 3]), INK.ocre) +
        ink(brush([[570, 70], [520, 62], [470, 52]], [70, 88]), INK.lima),
    ),
    stroke([[528, 64], [502, 58], [486, 46]], [26, 18], INK.oliva),
    stroke([[488, 48], [480, 40]], [19, 17], INK.nogal),
  ].join("");
}

function peeled(r) {
  // the skin still on: from the stalk at the foot up to where the peel parts
  const skin = bar([[786, 640], [736, 532], [682, 432], [632, 336]], (t) => 70 * Math.min(1, 0.6 + t * 1.6));
  const flesh = bar([[668, 402], [606, 292], [530, 192], [436, 104]], (t) => 68 * Math.min(1, 0.3 + (1 - t) * 2.8) * (t < 0.1 ? 0.9 + t : 1));

  // each flap: its outline, then the pale inside that shows as it falls open
  const petal = (outer, inner, i) => [ink(smooth(outer), INK.oro), ink(smooth(outer.map(([x, y, c]) => [x - 4, y - 5, c])), INK.limon), ink(smooth(inner), i ? INK.cream : INK.paja)].join("");

  return [
    ink(flesh.body, INK.arcilla),
    inside(
      "banana-flesh",
      flesh.body,
      ink(flesh.band(-1, 0.4), INK.paja) +
        ink(flesh.band(-1, 0.05), INK.cream) +
        // the strings left on the fruit
        ink(swell([[650, 370], [590, 270], [520, 186], [470, 138]], 7), INK.arcilla) +
        ink(swell([[622, 372], [566, 282], [520, 230]], 5), INK.paja),
    ),
    ink(smooth([[446, 100], [428, 100], [420, 82], [436, 74], [452, 88]]), INK.cuero),
    // the flap thrown back behind
    petal(
      [[640, 330], [686, 286], [752, 290], [794, 334], [808, 418, 1], [766, 366], [722, 350], [668, 362]],
      [[652, 330], [690, 302], [742, 304], [772, 336], [786, 374], [752, 346], [712, 336], [670, 346]],
      0,
    ),
    ink(skin.body, INK.ocre),
    inside("banana-skin", skin.body, ink(skin.band(-0.55, 1), INK.oro) + ink(skin.band(-0.1, 1), INK.limon) + ink(dots(r, 8, [640, 380, 760, 590], [2, 3]), INK.ocre)),
    petal(
      [[642, 318], [590, 296], [516, 300], [468, 344], [440, 438, 1], [494, 388], [544, 374], [604, 384], [652, 352]],
      [[624, 328], [584, 312], [524, 318], [484, 352], [466, 396], [502, 366], [550, 352], [606, 362]],
      1,
    ),
    petal(
      [[610, 336], [588, 396], [588, 468], [612, 540, 1], [650, 476], [670, 412], [672, 354], [640, 320]],
      [[620, 344], [604, 398], [602, 458], [614, 504], [638, 456], [654, 406], [656, 360], [638, 338]],
      1,
    ),
    ink(swell([[636, 350], [622, 404], [618, 468]], 5), INK.paja),
    // the green neck and stalk at the foot
    stroke([[760, 578], [786, 628], [800, 662]], [92, 48], INK.pera),
    stroke([[772, 590], [794, 640], [804, 668]], [26, 18], INK.oliva),
  ].join("");
}
