// Apio: round ribbed stalks of bright green rising from one crown, with flat
// toothed leaves at the top.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.granate,
  draw(r) {
    const stalks = [
      { line: [[640, 590], [556, 430], [492, 268], [412, 164]], w: 50, fill: INK.oliva },
      { line: [[690, 590], [736, 420], [760, 262], [818, 150]], w: 50, fill: INK.oliva },
      { line: [[656, 600], [600, 440], [566, 270], [528, 108]], w: 60, fill: INK.lima },
      { line: [[682, 600], [690, 420], [672, 250], [662, 84]], w: 62, fill: INK.lima },
      { line: [[650, 610], [580, 500], [520, 404], [470, 330]], w: 46, fill: INK.lima },
      { line: [[694, 606], [736, 500], [742, 388], [738, 262]], w: 54, fill: INK.lima },
      { line: [[668, 610], [646, 490], [622, 370], [610, 222]], w: 66, fill: INK.lima },
    ];
    const tops = [[412, 164, -50], [818, 150, 42], [528, 108, -18], [662, 84, 4], [470, 330, -70], [610, 222, -8]];
    return [
      ...tops.slice(0, 4).map(([x, y, a], i) => sprig(r, [x, y], a, 1.08, i % 2 ? INK.hoja : INK.verde)),
      ...stalks.map((s, i) => stalk(s, i)),
      sprig(r, [470, 330], -70, 0.8, INK.hoja),
      sprig(r, [612, 230], -8, 0.95, INK.verde),
      sprig(r, [740, 262], 24, 0.86, INK.hoja),
      // the trimmed crown
      ink(smooth([[594, 556], [668, 540], [742, 556], [736, 620], [668, 640], [600, 620]]), INK.brote),
      ink(smooth(oval(668, 588, 62, 28, { count: 9, r })), INK.cream),
      ink([0.72, 0.46, 0.22].map((f) => brush([[668 - 56 * f, 586], [668, 586 - 26 * f], [668 + 56 * f, 586]], () => 6, 16) + brush([[668 - 50 * f, 594], [668, 594 + 24 * f], [668 + 50 * f, 594]], () => 5, 16)).join(""), INK.oliva),
    ].join("");
  },
};

export default art;

function stalk({ line, w, fill }, i) {
  const width = (t) => w * (1 - t * 0.45);
  const shape = brush(line, width, 60);
  const shift = (dx) => line.map(([x, y]) => [x + dx, y]);
  return [
    ink(shape, fill),
    inside(`stalk${i}`, shape, ink(brush(shift(w * 0.3), (t) => width(t) * 0.42, 50), INK.aceite) + ink(brush(shift(-w * 0.22), (t) => width(t) * 0.13, 50), INK.paper) + ink(brush(shift(-w * 0.02), (t) => width(t) * 0.09, 50), INK.brote)),
  ].join("");
}

/** A celery leaf: three broad toothed leaflets on short stems. */
function sprig(r, at, rot, scale, color) {
  const out = [];
  for (const [dx, dy, a, s] of [[-62, -54, -46, 0.86], [58, -60, 40, 0.86], [-2, -104, 0, 1]]) {
    const [[x, y]] = place([[dx, dy]], at, rot, scale);
    const P = (pts) => place(pts, [x, y], rot + a, scale * s);
    const shape = smooth(P([[0, 34, 1], [-18, 8], [-52, 14, 1], [-36, -8], [-56, -34, 1], [-22, -26], [-26, -58, 1], [0, -40], [26, -62, 1], [22, -28], [56, -36, 1], [36, -8], [54, 12, 1], [18, 8]]), { k: 0.1 });
    out.push(ink(brush([at, [(at[0] + x) / 2, (at[1] + y) / 2], [x, y + 10]], [9, 5]), INK.lima));
    out.push(ink(shape, color));
    out.push(ink(brush(P([[0, 30], [0, -6], [0, -36]]), [6, 1.5]) + brush(P([[0, 6], [-20, -12], [-40, -24]]), [4, 1]) + brush(P([[0, 6], [20, -12], [40, -26]]), [4, 1]), INK.lima));
  }
  return out.join("");
}
