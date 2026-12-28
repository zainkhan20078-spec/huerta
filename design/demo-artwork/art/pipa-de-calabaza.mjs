// Pipa de calabaza: flat pointed seeds with a raised rim, some shelled green,
// next to the wedge of pumpkin they come from.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";

const SEED = [[0, -66, 1], [24, -44], [40, -6], [38, 32], [22, 56], [0, 62], [-22, 56], [-38, 32], [-40, -6], [-24, -44]];

const art = {
  ground: INK.granate,
  draw(r) {
    const seeds = [[470, 246, -36, 1.08, 0], [560, 330, 14, 1.12, 1], [662, 296, 62, 1.02, 0], [756, 372, -20, 1.04, 0], [624, 418, -72, 1.1, 0], [500, 384, 40, 0.98, 1], [722, 492, 24, 1.04, 0], [380, 168, 66, 0.86, 0], [570, 510, -14, 0.94, 1]];
    return [wedge(r), ...seeds.map(([x, y, rot, s, green], i) => seed(r, i, [x, y], rot, s, green))].join("");
  },
};

export default art;

/** A half-moon of pumpkin: ribbed skin below, orange flesh, stringy hollow. */
function wedge(r) {
  const skin = smooth([[420, 30, 1], [520, 176], [650, 244], [760, 220], [846, 130, 1], [860, 250], [762, 328], [640, 340], [512, 278], [430, 150]]);
  const flesh = smooth([[436, 30, 1], [536, 158], [652, 214], [756, 192], [834, 116, 1], [826, 232], [744, 296], [642, 306], [528, 252], [456, 146]]);
  const hollow = smooth([[462, 40, 1], [548, 122], [652, 158], [746, 138], [814, 92, 1], [770, 190], [660, 236], [548, 188], [488, 116]]);
  let strings = "";
  for (let i = 0; i < 26; i++) {
    const x = 490 + r() * 290;
    const y = 90 + r() * 120;
    strings += brush([[x, y], [x + 22 + r() * 20, y + 16 + r() * 14], [x + 52 + r() * 30, y + 8 + r() * 22]], [6, 1.5], 10);
  }
  return [
    ink(skin, INK.teja),
    inside("rind", skin, ink([[520, 250], [640, 300], [756, 270]].map(([x, y]) => brush([[x - 40, y - 60], [x, y], [x + 26, y + 60]], () => 14, 20)).join(""), INK.ladrillo)),
    ink(flesh, INK.naranja),
    inside("pulp", flesh, ink(dots(r, 70, [440, 60, 840, 320], [2, 4]), INK.oro)),
    ink(hollow, INK.oro),
    inside("cavity", hollow, ink(strings, INK.paja) + ink([[560, 140], [628, 186], [700, 168], [756, 124], [616, 128], [690, 122]].map(([x, y], i) => smooth(place(SEED, [x, y], -40 + i * 34, 0.42))).join(""), INK.cream)),
  ].join("");
}

function seed(r, i, at, rot, scale, green) {
  const P = (pts, f = 1) => place(pts.map(([x, y, c]) => [x * f, y * f, c]), at, rot, scale);
  const body = smooth(P(SEED));
  const [rim, face, light] = green ? [INK.aceite, INK.olivo, INK.oliva] : [INK.canela, INK.cream, INK.paper];
  return [
    ink(smooth(place(SEED.map(([x, y, c]) => [x + 9, y + 14, c]), at, rot, scale)), INK.key, 'opacity="0.34"'),
    ink(body, rim),
    ink(smooth(P(SEED, 0.82)), face),
    inside(`seed${i}`, body, ink(smooth(P([[0, -46, 1], [-22, -18], [-26, 20], [-14, 40], [-4, 6]])), light)),
    // shelled kernels are smooth: a midline would make leaves of them
    ink(dots(r, 9, [at[0] - 26, at[1] - 30, at[0] + 26, at[1] + 30], [1.6, 2.8]), green ? INK.brote : INK.canela),
  ].join("");
}
