// Guayaba: a round, pale yellow-green fruit wearing the dried crown of its blossom, among
// hard, strongly veined leaves. Cut, it is rose pink with a ring of pale seeds.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, leaf, oval, smooth, veins } from "../lib/shapes.mjs";
import { disc, frame, mould, packed, polar, stroke } from "../fruit-kit.mjs";

const BODY = [
  [0, -126], [44, -120], [88, -90], [112, -36], [114, 28], [96, 84], [58, 122], [18, 134], [-18, 134], [-58, 122],
  [-96, 84], [-114, 28], [-112, -36], [-88, -90], [-44, -120],
];

const art = {
  ground: INK.petroleo,
  draw(r) {
    return [
      blade([[636, 82], [546, 42], [446, 40], [352, 106]], 66),
      blade([[668, 66], [712, -6], [786, -30], [878, -20]], 56),
      blade([[688, 76], [770, 108], [812, 172], [820, 262]], 56),
      stroke([[862, 44], [760, 74], [670, 70], [588, 100]], [20, 11], INK.cuero),
      stroke([[588, 100], [568, 128], [558, 156]], [13, 11], INK.olivo),
      stroke([[690, 72], [710, 118], [722, 158]], [13, 11], INK.olivo),
      guava(r, "a", [545, 272], 15, 1.02),
      guava(r, "b", [736, 258], -20, 0.92),
      cut(r, 668, 452, 126),
    ].join("");
  },
};

export default art;

/** A leathery leaf, its side veins pressed deep and running nearly parallel. */
function blade(midrib, width) {
  const half = (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.9))), 0.7);
  const b = leaf(midrib, half);
  return [
    ink(b.d, INK.hoja),
    ink(b.halfD(1), INK.verde),
    ink(veins(b, half, { from: 0.08, to: 0.86, count: 8, width: 6, angle: 46, reach: 0.82, curve: 0.34 }), INK.lima, 'opacity="0.85"'),
    ink(brush(midrib, [10, 2]), INK.lima),
  ].join("");
}

function guava(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const box = [at[0] - 130 * scale, at[1] - 140 * scale, at[0] + 130 * scale, at[1] + 140 * scale];
  return [
    // the crown first, so the fruit sits over its foot
    ...[[[-10, 126], [-30, 146], [-40, 172]], [[0, 130], [-4, 156], [4, 180]], [[10, 126], [28, 148], [44, 164]]].map((s) => stroke(P(s), [17 * scale, 4], INK.siena)),
    mould(`guava-${id}`, BODY, { at, rot, scale, shade: INK.oliva, lit: INK.brote, f: 0.91, dx: -14, dy: -13 }, [
      ink(P.d(oval(34, 22, 58, 80, { count: 13, rot: 20, jitter: 0.2, r })), INK.lima),
      ink(dots(r, 150, box, [2, 3.8]), INK.lima),
      ink(dots(r, 44, box, [1.6, 2.8], (x, y) => Math.max(0, (x - at[0]) / 100 + (y - at[1]) / 140)), INK.cuero),
      ink(glint(r, at[0], at[1], 108 * scale, 120 * scale, { from: 182, to: 252, at: 0.72, count: 30, size: 4 }), INK.paper),
      ink(P.d(oval(0, 128, 30, 13, { count: 9, jitter: 0.2, r })), INK.oliva),
    ].join("")),
    ink(disc(r, ...P.point(0, -122), 11 * scale, 8 * scale), INK.olivo),
  ].join("");
}

function cut(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0, jitter = 0.01) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.94, { count: 14, jitter, r }));
  const at = polar(cx, cy, R, R * 0.94);
  let lobes = "";
  for (let i = 0; i < 5; i++) {
    const a = -90 + i * 72;
    lobes += smooth([at(a - 30, 0.2), at(a - 22, 0.52), at(a, 0.6), at(a + 22, 0.52), at(a + 30, 0.2), at(a, 0.1)]);
  }
  const seeds = packed(r, (x, y) => {
    const d = Math.hypot(x, y) / R;
    return d > 0.22 && d < 0.54;
  }, [-R, -R, R, R], 23)
    .map(([x, y]) => disc(r, cx + x, cy + y * 0.94, 8, 7, { rot: (Math.atan2(y, x) * 180) / Math.PI }))
    .join("");
  return [
    ink(ring(1, 12, 19), INK.umbria),
    ink(ring(1), INK.lima),
    ink(ring(0.93), INK.brote),
    ink(ring(0.86), INK.coral),
    ink(ring(0.66, 0, 0, 0.03), INK.rosa),
    ink(lobes, INK.coral),
    ink(seeds, INK.cream),
    ink(disc(r, cx, cy, R * 0.09), INK.rosa),
  ].join("");
}
