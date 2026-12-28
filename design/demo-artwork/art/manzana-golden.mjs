// Manzana Golden: tall-shouldered yellow-green apple with freckled lenticels, a long
// stalk and a ribbed base; beside it a half with its core and pips.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, place, smooth } from "../lib/shapes.mjs";

const BODY = [
  [0, -160], [56, -196], [128, -188], [178, -130], [192, -38], [176, 62], [134, 148], [92, 196],
  [46, 208], [6, 186], [-34, 210], [-82, 196], [-130, 144], [-172, 58], [-190, -40], [-176, -132],
  [-124, -190], [-54, -196],
];

const art = {
  ground: INK.granate,
  draw(r) {
    const at = [488, 236];
    const P = (pts) => place(pts, at, -6);
    const body = smooth(P(BODY));
    const lit = smooth(P(BODY.map(([x, y]) => [x * 0.93 - 22, y * 0.95 - 14])));
    // a faint flush on the sunny cheek: a second plate, never dots, or it reads as a bruise
    const blush = smooth(P(oval(168, 36, 128, 196, { count: 13, jitter: 0.05, r })));

    return [
      foliage([[492, 62], [560, 8], [666, 14], [752, 92]], pointed(70, 0.82), { side: 1, teeth: 2.2, toothCount: 24, width: 5 }),
      ink(body, INK.oliva),
      inside(
        "apple",
        body,
        ink(lit, INK.lima) +
          ink(blush, INK.oro, 'opacity="0.6"') +
          // lenticels
          ink(dots(r, 190, [300, 60, 690, 440], [2, 4]), INK.ocre) +
          ink(glint(r, 488, 236, 188, 194, { count: 62 }), INK.paper) +
          // the hollow the stalk grows from
          ink(smooth(P([[-62, -188], [-20, -152], [28, -150], [66, -188], [20, -172], [-18, -174]])), INK.oliva),
      ),
      ink(brush(P([[4, -158], [2, -206], [18, -246]]), [16, 11]), INK.nogal),
      ink(smooth(oval(510, -12, 10, 8, { count: 6 })), INK.nogal),
      cutHalf(r, 664, 444),
    ].join("");
  },
};

export default art;

function cutHalf(r, x, y) {
  const P = (pts, s = 0.8) => place(pts, [x, y], 14, s);
  // the core line of a cut apple: a heart drawn round two chambers
  const core = [[0, -50, 1], [38, -72], [72, -40], [66, 20], [32, 68], [0, 90, 1], [-32, 68], [-66, 20], [-72, -40], [-38, -72]];
  const chamber = (s) => P([[s * 4, -34, 1], [s * 28, -16], [s * 40, 18], [s * 24, 46, 1], [s * 10, 22]], 0.86);
  return [
    ink(smooth(place(BODY, [x + 14, y + 20], 14, 0.8)), INK.oliva),
    ink(smooth(P(BODY)), INK.lima),
    ink(smooth(P(BODY, 0.73)), INK.cream),
    ink(brush([...P(core, 0.86), P(core, 0.86)[0]], () => 4, 90), INK.oliva),
    ink(brush(P([[0, -150], [3, -92], [0, -44]], 0.8), [5, 3]) + brush(P([[0, 80], [-3, 112], [0, 142]], 0.8), [3, 5]), INK.oliva),
    ink(smooth(chamber(1)) + smooth(chamber(-1)), INK.paja),
    ink(smooth(P([[8, -22, 1], [26, 2], [28, 26], [16, 30], [8, 8]], 0.86)) + smooth(P([[-8, -22, 1], [-8, 8], [-16, 30], [-28, 26], [-26, 2]], 0.86)), INK.nogal),
    ink(smooth(oval(...P([[0, 154]], 0.8)[0], 13, 9, { count: 7, jitter: 0.3, r })), INK.nogal),
    ink(brush(P([[0, -156], [0, -190], [14, -216]], 0.8), [11, 8]), INK.nogal),
  ].join("");
}
