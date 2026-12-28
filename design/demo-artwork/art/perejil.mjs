// Perejil: flat-leaf parsley, its leaflets cut into sharp triangles, tied with a
// yellow rubber band. No flowers and no roots, which is how it differs from
// coriander at a glance.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.salvia,
  draw(r) {
    const tie = [650, 470];
    const stems = [[446, 236], [496, 128], [584, 78], [682, 60], [764, 112], [806, 232], [596, 214], [706, 220], [520, 320], [784, 344]];
    const out = stems.map(([x, y], i) => ink(brush([[tie[0] + (i - 5) * 6, 600], [tie[0] + (i - 5) * 3, tie[1]], [(tie[0] + x) / 2, (tie[1] + y) / 2 - 14], [x, y]], [15, 6]), i % 2 ? INK.hoja : INK.olivo));
    for (const [i, [x, y]] of stems.entries()) {
      const turn = (Math.atan2(y - tie[1], x - tie[0]) * 180) / Math.PI + 90;
      out.push(leaflet(r, [x - Math.cos(((turn - 90) * Math.PI) / 180) * 20, y - Math.sin(((turn - 90) * Math.PI) / 180) * 20], turn - 70, 0.82, i), leaflet(r, [x, y + 14], turn + 68, 0.8, i + 1), leaflet(r, [x, y], turn, 1.08, i));
    }
    out.push(ink(brush([[606, 468], [650, 482], [702, 466]], () => 28), INK.oro), ink(brush([[610, 462], [650, 474], [696, 461]], () => 6), INK.paja));
    return out.join("");
  },
};

export default art;

/**
 * Three separate wedges on short stalks, each split into three blunt-pointed
 * fingers. Soft points: hard spikes would make it holly.
 */
function leaflet(r, at, turn, scale, tone) {
  const P = (pts) => place(pts, at, turn + (r() - 0.5) * 16, scale);
  const wedge = (angle, reach, len, w) => {
    const Q = (pts) => place(pts.map(([x, y, c]) => [x, y - reach, c]), [0, 0], angle);
    return smooth(P(Q([[0, 4, 1], [w * 0.3, -len * 0.3], [w * 0.95, -len * 0.56], [w * 0.98, -len * 0.82], [w * 0.62, -len * 0.74], [w * 0.36, -len * 0.56, 1], [w * 0.34, -len * 0.92], [0, -len * 1.14], [-w * 0.34, -len * 0.92], [-w * 0.36, -len * 0.56, 1], [-w * 0.62, -len * 0.74], [-w * 0.98, -len * 0.82], [-w * 0.95, -len * 0.56], [-w * 0.3, -len * 0.3]])), { k: 0.14 });
  };
  const dark = tone % 2 ? INK.verde : INK.bosque;
  return [
    ink([-66, 0, 66].map((a) => brush(P(place([[0, 8], [0, -12], [0, -34]], [0, 0], a)), [7, 4], 8)).join(""), INK.olivo),
    ink(wedge(-66, 22, 50, 25) + wedge(66, 22, 50, 25), dark),
    ink(wedge(0, 30, 58, 29), tone % 2 ? INK.hoja : INK.verde),
    ink([[-66, 26], [0, 36], [66, 26]].map(([a, d]) => brush(P(place([[0, -d], [0, -d - 20], [0, -d - 40]], [0, 0], a)), [4.5, 1], 8)).join(""), INK.lima),
  ].join("");
}
