// Nuez, in the shell: pale wrinkled shells with their raised seam, and one cracked
// open on the kernel.
import { INK } from "../lib/inks.mjs";
import { walnutHalf } from "../lib/pantry.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth } from "../lib/shapes.mjs";

// round, a little knobbly, pointed at one end
const SHELL = [
  [2, -188, 1], [34, -168], [88, -156], [126, -120], [158, -76], [164, -28], [172, 18], [158, 66], [138, 108],
  [96, 140], [48, 156], [2, 166], [-46, 154], [-94, 136], [-132, 100], [-160, 54], [-164, 6], [-166, -44],
  [-138, -96], [-100, -138], [-46, -168],
];

const art = {
  ground: INK.vino,
  draw(r) {
    return [whole(r, "b", [714, 138], 34, 0.74), whole(r, "a", [494, 214], -20, 0.98), cracked(r, [650, 438], 14)].join("");
  },
};

export default art;

const turned = (at, rot, f = 1) => {
  const c = Math.cos((rot * Math.PI) / 180) * f;
  const s = Math.sin((rot * Math.PI) / 180) * f;
  return (pts) => pts.map(([x, y, k]) => [at[0] + x * c - y * s, at[1] + x * s + y * c, k]);
};

/**
 * The wrinkles: grooves mostly running from tip to base, forking and petering
 * out, taken from the walls of an irregular mesh with many walls left out.
 */
function grooves(r) {
  const STRETCH = 1.9;
  const seeds = [];
  for (let row = -3; row <= 3; row++) {
    for (let col = -5; col <= 5; col++) seeds.push([col * 54 + (row % 2) * 27 + (r() - 0.5) * 46, row * 36 + (r() - 0.5) * 30]);
  }
  const walls = new Map();
  for (const [i, p] of seeds.entries()) {
    // Voronoi cell: a big square trimmed by the bisector to every other seed
    let cell = [[p[0] - 90, p[1] - 90], [p[0] + 90, p[1] - 90], [p[0] + 90, p[1] + 90], [p[0] - 90, p[1] + 90]];
    for (const [j, q] of seeds.entries()) {
      if (i === j || Math.hypot(q[0] - p[0], q[1] - p[1]) > 190) continue;
      const v = [q[0] - p[0], q[1] - p[1]];
      const side = (a) => (a[0] - (p[0] + q[0]) / 2) * v[0] + (a[1] - (p[1] + q[1]) / 2) * v[1];
      const out = [];
      cell.forEach((a, k) => {
        const b = cell[(k + 1) % cell.length];
        const [sa, sb] = [side(a), side(b)];
        if (sa <= 0) out.push(a);
        if (sa * sb < 0) out.push([a[0] + ((b[0] - a[0]) * sa) / (sa - sb), a[1] + ((b[1] - a[1]) * sa) / (sa - sb)]);
      });
      cell = out;
    }
    cell.forEach((a, k) => {
      const b = cell[(k + 1) % cell.length];
      const key = [a, b].map((e) => e.map(Math.round).join()).sort().join(" ");
      walls.set(key, [[a[0], a[1] * STRETCH], [b[0], b[1] * STRETCH]]);
    });
  }
  return [...walls.values()]
    .filter(() => r() < 0.7)
    .map(([a, b]) => {
      const bend = (r() - 0.5) * 0.55;
      const mid = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * bend, (a[1] + b[1]) / 2 + (b[0] - a[0]) * bend];
      return { points: [a, mid, b], width: 5 + r() * 8 };
    });
}

function whole(r, id, at, rot, f) {
  const P = turned(at, rot, f);
  const body = smooth(P(SHELL));
  let dark = "";
  let lit = "";
  for (const { points, width } of grooves(r)) {
    const shape = (t) => width * f * (0.5 + 0.65 * Math.sin(Math.PI * t));
    const line = P(points);
    // light from the upper left falls on the far (lower right) wall of a groove
    lit += brush(line.map(([x, y]) => [x + 6, y + 6]), (t) => shape(t) * 0.85, 12);
    dark += brush(line, shape, 12);
  }
  const box = [at[0] - 190 * f, at[1] - 200 * f, at[0] + 190 * f, at[1] + 190 * f];
  return [
    ink(smooth(turned([at[0] + 14, at[1] + 22], rot, f)(SHELL)), INK.key, 'opacity="0.45"'),
    ink(body, INK.cuero),
    inside(
      `walnut-${id}`,
      body,
      ink(smooth(P(SHELL.map(([x, y, k]) => [x * 0.92 - 18, y * 0.93 - 14, k]))), INK.canela) +
        ink(smooth(P(oval(-58, -66, 70, 82, { count: 11, jitter: 0.2, r }))), INK.arcilla) +
        ink(lit, INK.paja, 'opacity="0.8"') +
        ink(dark, INK.siena) +
        ink(dots(r, 90, box, [1.8, 3.4]), INK.siena),
    ),
    // the raised seam where the shell splits: lit on its left, shaded on its right
    ink(brush(P([[10, -176], [2, -94], [20, -4], [4, 84], [18, 160]]), (t) => (6 + 20 * Math.sin(Math.PI * t)) * f, 60), INK.nogal),
    ink(brush(P([[0, -184], [-12, -96], [6, -6], [-10, 82], [6, 166]]), (t) => (8 + 24 * Math.sin(Math.PI * t)) * f, 60), INK.arcilla),
    ink(brush(P([[-6, -170], [-19, -96], [-1, -6], [-17, 82], [-2, 150]]), (t) => 8 * f * Math.sin(Math.PI * t), 60), INK.paja),
  ].join("");
}

function cracked(r, at, rot) {
  const P = turned(at, rot);
  const ring = (f) => smooth(P(SHELL.map(([x, y, k]) => [x * f, y * f, k])));
  return [
    ink(smooth(turned([at[0] + 14, at[1] + 22], rot)(SHELL)), INK.key, 'opacity="0.45"'),
    ink(ring(1.04), INK.cuero),
    ink(ring(0.99), INK.arcilla),
    ink(ring(0.9), INK.siena),
    ink(ring(0.85), INK.nogal),
    walnutHalf(r, "nuez-kernel", [at[0], at[1] - 4], rot - 4, 1.18),
  ].join("");
}
