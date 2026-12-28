// Pera Ercolina: the little early summer pear, plump and short-necked, yellow-green
// with a bright red cheek, hanging in a cluster from its spur.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, glint, oval, smooth, star } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, stroke } from "../lib/fruit.mjs";

const BODY = [
  [0, -242], [26, -234], [42, -208], [58, -168], [94, -136], [112, -90], [104, -42], [74, -10], [32, 4], [-10, 2],
  [-56, -6], [-94, -32], [-114, -78], [-106, -128], [-74, -166], [-48, -198], [-34, -230], [-20, -241],
];

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [
      foliage([[640, 70], [560, 14], [470, 14], [388, 78]], pointed(52, 0.8), { side: -1, width: 5 }),
      foliage([[708, 72], [762, 132], [776, 226], [836, 300]], pointed(50, 0.8), { side: 1, width: 5 }),
      // the spur they hang from
      stroke([[836, -6], [748, 56], [646, 74], [540, 62], [466, 40]], [38, 18], INK.nogal),
      stroke([[830, -14], [744, 46], [646, 62], [544, 50], [474, 32]], [9, 5], INK.cuero),
      stroke([[646, 72], [652, 92], [646, 108]], [14, 11], INK.nogal),
      pear(r, "back", [632, 300], 3, 0.84),
      stroke([[540, 64], [522, 96], [520, 140]], [15, 11], INK.nogal),
      pear(r, "left", [488, 368], 9, 0.94),
      stroke([[704, 68], [716, 116], [712, 190]], [14, 11], INK.nogal),
      pear(r, "right", [746, 436], -10, 1.02),
      foliage([[690, 64], [724, 8], [782, -8], [836, 12]], pointed(34, 0.8), { side: 1, width: 5 }),
    ].join("");
  },
};

export default art;

function pear(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const box = [at[0] - 140 * scale, at[1] - 260 * scale, at[0] + 140 * scale, at[1] + 20];
  const eye = P.point(8, -6);
  const [cx, cy] = P.point(62, -84);
  const flush = (x, y) => Math.max(0, 1 - Math.hypot(x - cx, (y - cy) * 0.82) / (108 * scale));
  return [
    drop(BODY, at, rot, scale, INK.petroleo, -7, 6),
    mould(`ercolina-${id}`, BODY, { at, rot, scale, shade: INK.ocre, lit: INK.paja, f: 0.92 }, [
      ink(dots(r, 130, box, [2, 4]), INK.pera),
      // the flush on the sunny cheek: thin ink, breaking into freckles at its edge
      ink(P.d(oval(72, -88, 70, 96, { count: 15, jitter: 0.14, r })), INK.coral, 'opacity="0.8"'),
      ink(P.d(oval(90, -82, 46, 78, { count: 13, jitter: 0.2, r })), INK.rojo, 'opacity="0.75"'),
      ink(dots(r, 210, box, [2, 4.4], (x, y) => Math.pow(flush(x, y), 0.6) * (flush(x, y) < 0.62 ? 1 : 0)), INK.coral),
      ink(dots(r, 70, box, [1.8, 3.4], (x, y) => Math.pow(flush(x, y), 1.5)), INK.rojo),
      ink(dots(r, 40, box, [1.5, 2.6]), INK.siena),
      ink(glint(r, at[0], at[1] - 82 * scale, 110 * scale, 96 * scale, { from: 180, to: 258, at: 0.74, count: 40, rot }), INK.paper),
    ].join("")),
    ink(smooth(star(eye[0], eye[1], 5, 14 * scale, 7 * scale, -90 + rot, r)), INK.siena),
    ink(disc(r, ...P.point(0, -240), 9 * scale, 7 * scale), INK.siena),
  ].join("");
}
