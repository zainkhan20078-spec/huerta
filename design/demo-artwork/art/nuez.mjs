// Nuez: the furrowed round shell with its raised seam, and a half opened to show
// the folded kernel.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, smooth } from "../lib/shapes.mjs";

const SHELL = [
  [2, -184, 1], [40, -168], [110, -140], [158, -76], [168, 6], [146, 90], [88, 146], [10, 166], [-70, 150],
  [-136, 100], [-168, 18], [-160, -68], [-112, -134], [-40, -168],
];

const art = {
  ground: INK.vino,
  draw(r) {
    return [whole(r, [486, 224], -18), open(r, [660, 430], 16)].join("");
  },
};

export default art;

const turned = (at, rot, f = 1) => {
  const c = Math.cos((rot * Math.PI) / 180) * f;
  const s = Math.sin((rot * Math.PI) / 180) * f;
  return (pts) => pts.map(([x, y, k]) => [at[0] + x * c - y * s, at[1] + x * s + y * c, k]);
};

/**
 * The wrinkles of a walnut: grooves that run mostly from tip to base, forking and
 * petering out. They are taken from the walls of an irregular, lengthwise mesh,
 * leaving many walls out so no two ridges are alike.
 */
function grooves(r) {
  const STRETCH = 2.1;
  const seeds = [];
  for (let row = -3; row <= 3; row++) {
    for (let col = -5; col <= 5; col++) {
      seeds.push([col * 58 + (row % 2) * 30 + (r() - 0.5) * 52, row * 36 + (r() - 0.5) * 32]);
    }
  }
  const walls = new Map();
  for (const [i, p] of seeds.entries()) {
    // Voronoi cell: a big square trimmed by the bisector to every other seed
    let cell = [[p[0] - 90, p[1] - 90], [p[0] + 90, p[1] - 90], [p[0] + 90, p[1] + 90], [p[0] - 90, p[1] + 90]];
    for (const [j, q] of seeds.entries()) {
      if (i === j || Math.hypot(q[0] - p[0], q[1] - p[1]) > 190) continue;
      const n = [q[0] - p[0], q[1] - p[1]];
      const side = (v) => (v[0] - (p[0] + q[0]) / 2) * n[0] + (v[1] - (p[1] + q[1]) / 2) * n[1];
      const out = [];
      cell.forEach((v, k) => {
        const w = cell[(k + 1) % cell.length];
        const [sv, sw] = [side(v), side(w)];
        if (sv <= 0) out.push(v);
        if (sv * sw < 0) out.push([v[0] + ((w[0] - v[0]) * sv) / (sv - sw), v[1] + ((w[1] - v[1]) * sv) / (sv - sw)]);
      });
      cell = out;
    }
    cell.forEach((v, k) => {
      const w = cell[(k + 1) % cell.length];
      const key = [v, w].map((e) => e.map(Math.round).join()).sort().join(" ");
      walls.set(key, [[v[0], v[1] * STRETCH], [w[0], w[1] * STRETCH]]);
    });
  }
  return [...walls.values()]
    .filter(() => r() < 0.76)
    .map(([v, w]) => {
      const bend = (r() - 0.5) * 0.5;
      const mid = [(v[0] + w[0]) / 2 - (w[1] - v[1]) * bend, (v[1] + w[1]) / 2 + (w[0] - v[0]) * bend];
      return { points: [v, mid, w], width: 5 + r() * 9 };
    });
}

function whole(r, at, rot) {
  const P = turned(at, rot);
  const body = smooth(P(SHELL));
  let dark = "";
  let lit = "";
  for (const { points, width } of grooves(r)) {
    const shape = (t) => width * (0.55 + 0.6 * Math.sin(Math.PI * t));
    lit += brush(P(points.map(([x, y]) => [x - 7, y - 4])), (t) => shape(t) * 0.7, 12);
    dark += brush(P(points), shape, 12);
  }
  return [
    ink(smooth(turned([at[0] + 14, at[1] + 22], rot)(SHELL)), INK.nogal),
    ink(body, INK.cuero),
    inside(
      "walnut",
      body,
      ink(smooth(P(SHELL.map(([x, y, k]) => [x * 0.9 - 22, y * 0.92 - 16, k]))), INK.canela) +
        ink(lit, INK.paja, 'opacity="0.65"') +
        ink(dark, INK.siena) +
        ink(dots(r, 130, [at[0] - 180, at[1] - 190, at[0] + 180, at[1] + 180], [1.8, 3.6]), INK.siena),
    ),
    // the raised seam where the shell splits
    ink(brush(P([[2, -184], [-10, -94], [8, -4], [-8, 84], [8, 166]]), (t) => 10 + 30 * Math.sin(Math.PI * t), 60), INK.paja),
    ink(brush(P([[4, -172], [-4, -94], [14, -4], [-2, 84], [10, 156]]), (t) => 3 + 8 * Math.sin(Math.PI * t), 60), INK.siena),
  ].join("");
}

function open(r, at, rot) {
  const P = turned(at, rot, 0.96);
  // the two halves of the kernel, each a knot of folds
  const LOBE = [[12, -122], [54, -130], [66, -96], [112, -94], [106, -52], [134, -26], [110, 4], [132, 44], [92, 58], [98, 100], [52, 100], [36, 126], [12, 108], [20, 60], [10, 20], [22, -30], [10, -76]];
  const folds = [
    [[30, -104], [52, -78], [40, -52], [74, -40]],
    [[96, -70], [78, -44], [96, -18], [72, -2]],
    [[30, -20], [56, -6], [42, 24], [70, 38], [56, 68]],
    [[104, 24], [84, 40], [92, 70]],
    [[24, 74], [44, 78], [36, 102]],
  ];
  const kernel = (mirror) => {
    const flip = (pts) => pts.map(([x, y]) => [x * mirror, y]);
    const shape = smooth(P(flip(LOBE)));
    return [
      ink(shape, INK.cuero),
      inside(`kernel-${mirror}`, shape, ink(smooth(P(flip(LOBE).map(([x, y]) => [x * 0.94 - 6, y * 0.96 - 7]))), INK.cream)),
      ink(folds.map((f) => brush(P(flip(f)), (t) => 9 * Math.sin(Math.PI * t) + 1.5, 24)).join(""), INK.canela),
    ].join("");
  };
  return [
    ink(smooth(turned([at[0] + 14, at[1] + 22], rot, 0.96)(SHELL)), INK.nogal),
    ink(smooth(P(SHELL)), INK.cuero),
    ink(smooth(P(SHELL.map(([x, y, k]) => [x * 0.93, y * 0.93, k]))), INK.canela),
    ink(smooth(P(SHELL.map(([x, y, k]) => [x * 0.82, y * 0.82, k]))), INK.nogal),
    kernel(1),
    kernel(-1),
    ink(dots(r, 24, [at[0] - 110, at[1] - 110, at[0] + 110, at[1] + 110], [1.8, 3]), INK.canela),
  ].join("");
}
