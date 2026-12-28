// Patata: a knobbly table potato half peeled, its skin coming away in one curl,
// with two whole ones behind. Nothing else in the shop is peeled like this.
// (Patata agria and patata roja are their own pictures.)
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth, spine } from "../lib/shapes.mjs";

// knobbly, never waisted
const TUBER = [
  [-150, -14], [-128, -66], [-70, -86], [-24, -104], [36, -96], [96, -98], [140, -52], [152, 8], [126, 56], [72, 72],
  [24, 100], [-44, 96], [-112, 78], [-146, 36],
];

const art = {
  ground: INK.indigo,
  draw(r) {
    return [
      potato(r, "c", [732, 124], 62, 0.9, [[-70, -20], [20, 34], [70, -30]]),
      potato(r, "b", [488, 122], -18, 0.82, [[-66, -26], [8, 30], [56, -24], [-20, -48]]),
      peeled(r, [602, 290], -26, 1.24),
      curl(r),
    ].join("");
  },
};

export default art;

/** An eye: a shallow crease with two tiny buds. */
function eye(r, P, x, y) {
  const crease = brush(P([[x - 21, y + 2], [x - 3, y - 9], [x + 20, y]]), (t) => 9 * Math.sin(Math.PI * t) + 0.8, 16);
  const under = brush(P([[x - 14, y + 9], [x - 1, y + 4], [x + 12, y + 10]]), (t) => 7 * Math.sin(Math.PI * t), 12);
  const buds = [[-4, 2], [7, 4]].map(([dx, dy]) => smooth(oval(...P([[x + dx, y + dy]])[0], 3.8, 3.2, { count: 6, r }))).join("");
  return ink(under, INK.cuero) + ink(crease + buds, INK.siena);
}

/** The dull, earthy skin, inside the clip of one potato. */
function skin(r, at, P, reach) {
  const box = [at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach];
  return (
    ink(smooth(P(TUBER.map(([x, y]) => [x * 0.93 - 12, y * 0.9 - 13]))), INK.canela) +
    ink(dots(r, 190, box, [1.6, 3.6]), INK.cuero) +
    ink(dots(r, 60, box, [3, 6], (x, y) => Math.max(0, (x - at[0]) / reach + (y - at[1]) / reach)), INK.siena, 'opacity="0.65"') +
    ink(dots(r, 46, box, [2, 3.8], (x, y) => Math.max(0, 1 - Math.hypot(x - at[0] + 62, y - at[1] + 56) / 70)), INK.arcilla)
  );
}

function potato(r, id, at, rot, scale, eyes) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(TUBER));
  return [
    ink(smooth(P(TUBER.map(([x, y]) => [x + 10, y + 17]))), INK.key, 'opacity="0.4"'),
    ink(body, INK.cuero),
    inside(`potato-${id}`, body, skin(r, at, P, 165 * scale)),
    eyes.map(([x, y]) => eye(r, P, x, y)).join(""),
  ].join("");
}

/** The knife has taken the skin off the lower half, leaving flat pale facets. */
function peeled(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(TUBER));
  const bare = smooth(P([[-170, 14], [-104, -6], [-52, 16], [6, -2], [58, 20], [112, -4], [180, 2], [180, 140], [-170, 140]]));
  const facets = [
    [[-150, 22], [-100, 2], [-56, 26], [-70, 84], [-124, 74]],
    [[-48, 26], [8, 8], [52, 30], [32, 98], [-40, 92]],
    [[62, 30], [112, 8], [152, 14], [124, 60], [66, 76]],
  ];
  return [
    ink(smooth(P(TUBER.map(([x, y]) => [x + 10, y + 18]))), INK.key, 'opacity="0.45"'),
    ink(body, INK.cuero),
    inside(
      "peeled",
      body,
      skin(r, at, P, 165 * scale) +
        ink(bare, INK.paja) +
        ink(facets.map((f) => smooth(P(f), { k: 0.07 })).join(""), INK.cream),
    ),
    // the thin edge of skin the knife left
    ink(brush(P([[-148, 17], [-104, -4], [-52, 18], [6, 0], [58, 22], [112, -2], [150, 4]]), () => 10, 80), INK.siena),
    [[-92, -46], [-12, -62], [70, -42], [-48, -14], [112, -28]].map(([x, y]) => eye(r, P, x, y)).join(""),
  ].join("");
}

/**
 * One unbroken peeling, still attached where the knife stopped: skin outside, and
 * the pale inner face showing along the stretch where it has turned over.
 */
function curl(r) {
  const line = [[704, 270], [764, 322], [778, 402], [730, 464], [654, 478], [628, 530], [662, 574], [728, 566]];
  const points = spine(line, 100).map((p) => [p.x, p.y]);
  const width = (t) => 30 + 22 * Math.abs(Math.cos(Math.PI * t * 1.7));
  const turned = points.slice(34, 72);
  return [
    ink(brush(line.map(([x, y]) => [x + 9, y + 15]), () => 34, 100), INK.key, 'opacity="0.4"'),
    ink(brush(points, width, 100), INK.cuero),
    inside("peeling", brush(points, width, 100), ink(dots(r, 130, [610, 260, 810, 600], [1.8, 3.8]), INK.siena)),
    ink(brush(turned, (t) => 40 * Math.sin(Math.PI * (0.08 + t * 0.84)), 60), INK.cream),
    ink(brush(points.slice(2, 30).map(([x, y]) => [x - 5, y - 6]), (t) => 8 * Math.sin(Math.PI * t), 30), INK.canela),
    ink(brush(points.slice(76, 98).map(([x, y]) => [x, y - 9]), (t) => 8 * Math.sin(Math.PI * t), 24), INK.canela),
  ].join("");
}
