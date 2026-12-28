// Cereza: bright red and glossy, hanging in pairs from long green stalks, which is what
// tells it from the dark stalkless picota.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { glint, smooth } from "../lib/shapes.mjs";
import { disc, frame, mould, stroke } from "../fruit-kit.mjs";

// heart-shaped, dimpled where the stalk goes in
const BODY = [
  [0, -62], [28, -80], [66, -70], [86, -34], [84, 14], [60, 56], [26, 76], [0, 74], [-28, 78], [-64, 54], [-86, 12],
  [-86, -36], [-64, -72], [-28, -80],
];

const art = {
  ground: INK.cream,
  draw(r) {
    const stalks = [
      [[636, 42], [556, 100], [520, 172]],
      [[636, 42], [650, 130], [646, 234]],
      [[726, 46], [744, 170], [712, 334]],
      [[726, 46], [800, 116], [806, 222]],
    ];
    return [
      foliage([[680, 40], [604, -16], [508, -14], [426, 52]], pointed(58, 0.82), { side: -1, width: 5, teeth: 2.6, toothCount: 22 }),
      foliage([[692, 38], [746, -20], [810, -22], [880, 20]], pointed(50, 0.82), { side: 1, width: 5, teeth: 2.6, toothCount: 22 }),
      stroke([[660, -20], [686, 36], [712, 52]], [28, 22], INK.nogal),
      ...stalks.map((s) => stroke(s, [12, 8], INK.oliva)),
      ink(disc(r, 636, 44, 13, 11) + disc(r, 726, 48, 13, 11), INK.siena),
      cherry(r, "a", [516, 236], 14, 0.96),
      cherry(r, "b", [806, 282], -10, 0.92),
      cherry(r, "c", [648, 304], -4, 1.04),
      cherry(r, "d", [712, 408], 9, 1.1),
      cherry(r, "e", [574, 466], -38, 0.94),
      stroke([[560, 420], [520, 372], [470, 356]], [11, 8], INK.oliva),
    ].join("");
  },
};

export default art;

function cherry(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  return [
    mould(`cherry-${id}`, BODY, { at, rot, scale, shade: INK.granate, lit: INK.rojo, f: 0.9 }, [
      ink(glint(r, at[0], at[1], 84 * scale, 78 * scale, { from: 178, to: 256, at: 0.68, count: 26, size: 5.6 }), INK.rosa),
      ink(disc(r, at[0] - 30 * scale, at[1] - 34 * scale, 8 * scale, 11 * scale, { rot: 38 }), INK.paper),
    ].join("")),
    ink(smooth(P([[-22, -62], [0, -52], [22, -62], [2, -70]])), INK.vino),
  ].join("");
}
