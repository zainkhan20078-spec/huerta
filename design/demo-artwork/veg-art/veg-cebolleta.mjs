// Cebolleta: a bunch of spring onions, small white bulbs with their beards of root and long
// hollow green leaves, held by a rubber band.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.granate,
  draw(r) {
    // [root end, neck, leaf tips...], back to front
    const onions = [
      { base: [778, 392], neck: [650, 266], tips: [[[560, 130], [520, -30]], [[640, 130], [690, -30]]], w: 62 },
      { base: [722, 452], neck: [584, 318], tips: [[[456, 180], [372, 10]], [[520, 170], [470, -40]]], w: 70 },
      { base: [650, 502], neck: [540, 376], tips: [[[420, 270], [262, 190]], [[452, 206], [384, 74]]], w: 72 },
      { base: [790, 488], neck: [690, 352], tips: [[[614, 200], [600, 20]], [[724, 196], [800, 20]]], w: 62 },
    ];
    return [
      ...onions.map((o, i) => onion(r, i, o)),
      // the band
      ink(brush([[600, 414], [662, 388], [716, 344], [752, 296]], [26, 24], 30), INK.oro),
      ink(brush([[600, 406], [660, 380], [712, 338], [746, 292]], [6, 5], 30), INK.paja),
    ].join("");
  },
};

export default art;

function onion(r, i, { base, neck, tips, w }) {
  const mid = [(base[0] + neck[0]) / 2, (base[1] + neck[1]) / 2];
  const white = [base, mid, neck, [neck[0] - (base[0] - neck[0]) * 0.3, neck[1] - (base[1] - neck[1]) * 0.3]];
  // swollen just above the roots, slimming into the neck
  const bulb = brush(white, (t) => w * (t < 0.26 ? 0.62 + t * 1.5 : Math.max(0.56, 1.01 - (t - 0.26) * 1.05)), 40);
  const [dx, dy] = [base[0] - neck[0], base[1] - neck[1]];
  const m = Math.hypot(dx, dy);
  const at = (f, side) => [base[0] + (dx / m) * f - (dy / m) * side, base[1] + (dy / m) * f + (dx / m) * side];
  let roots = "";
  for (let k = 0; k < 11; k++) {
    const u = (k / 10 - 0.5) * 2;
    const len = 34 + r() * 40;
    roots += brush([at(4, u * w * 0.18), at(len * 0.6, u * w * 0.34 + (r() - 0.5) * 14), at(len, u * w * 0.5 + (r() - 0.5) * 30)], [6, 1.4], 10);
  }
  const leaves = tips.map(([via, tip], k) => {
    const line = [mid, neck, via, tip];
    const width = (t) => (t < 0.24 ? w * 0.56 : w * 0.56 * (1 - Math.pow((t - 0.24) / 0.76, 1.6) * 0.86));
    const tube = brush(line, width, 56);
    const shade = [INK.verde, INK.hoja, INK.hoja, INK.olivo][(i + k) % 4];
    const lit = [INK.hoja, INK.oliva, INK.lima, INK.hoja][(i + k) % 4];
    return ink(tube, shade) + inside(`leaf-${i}-${k}`, tube, ink(brush(line.map(([x, y]) => [x - w * 0.14, y - w * 0.12]), (t) => width(t) * 0.62, 56), lit) + ink(brush(line.map(([x, y]) => [x - w * 0.2, y - w * 0.16]), (t) => 6 * Math.sin(Math.PI * t), 40), INK.brote));
  });
  return [
    ink(roots, INK.cream),
    ...leaves,
    ink(bulb, INK.cream),
    inside(
      `bulb-${i}`,
      bulb,
      ink(brush(white.map(([x, y]) => [x - w * 0.18, y - w * 0.14]), (t) => w * 0.7 * (t < 0.26 ? 0.66 + t : 1 - t * 0.6), 40), INK.paper) +
        ink(brush([mid, neck, white[3]], (t) => w * 0.6 * t, 24), INK.brote) +
        ink(brush([at(-6, w * 0.1), mid, neck], [5, 2], 20), INK.salvia),
    ),
    ink(smooth(oval(...at(2, 0), w * 0.2, w * 0.14, { count: 8, rot: (Math.atan2(dy, dx) * 180) / Math.PI + 90, jitter: 0.2, r })), INK.arcilla),
  ].join("");
}
