// Col: a tight pale-green head still cupped in its broad veined outer leaves.
import { wrapper } from "../lib/greens.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.violeta,
  draw(r) {
    const head = smooth(oval(560, 238, 196, 188, { count: 12, jitter: 0.015, r }));
    const fold = (line, w) => brush(line, (t) => w * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08)), 40);
    return [
      wrapper([[600, 420], [470, 300], [388, 170], [356, 40]], 130, { fill: INK.hoja, shade: INK.verde }),
      wrapper([[640, 420], [770, 310], [826, 180], [838, 48]], 120, { fill: INK.verde, shade: INK.bosque, phase: 2 }),
      wrapper([[620, 380], [606, 220], [640, 80], [676, -30]], 130, { fill: INK.hoja, shade: INK.verde, phase: 4 }),
      ink(head, INK.lima),
      inside(
        "cabbage",
        head,
        ink(smooth(oval(526, 206, 178, 170, { count: 12, r })), INK.brote) +
          ink(fold([[396, 260], [470, 120], [600, 62], [716, 96]], 20) + fold([[730, 130], [640, 210], [566, 320], [556, 430]], 24), INK.lima) +
          ink(fold([[588, 84], [520, 170], [470, 190], [428, 180]], 9) + fold([[640, 200], [660, 120], [704, 100]], 8) + fold([[592, 300], [520, 250], [452, 270]], 10) + fold([[610, 260], [680, 280], [730, 340]], 9), INK.paper) +
          ink(dots(r, 70, [380, 60, 760, 430], [1.6, 3], (x, y) => Math.max(0, (x - 560) / 190 + (y - 238) / 190)), INK.oliva),
      ),
      wrapper([[636, 500], [520, 440], [430, 368], [356, 292]], 104, { fill: INK.olivo, shade: INK.verde, phase: 1 }),
      wrapper([[640, 500], [720, 420], [762, 320], [770, 190]], 110, { fill: INK.olivo, shade: INK.verde, phase: 3 }),
    ].join("");
  },
};

export default art;
