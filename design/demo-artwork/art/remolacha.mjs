// Remolacha: dark crimson globes with a rat-tail root, sold with their red-ribbed leaves, and a
// half showing the rings of two reds that no radish has.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, leaf, oval, smooth, veins } from "../lib/shapes.mjs";
import { mixed } from "../lib/veg.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [
      // leaves on their red stalks, behind the roots
      blade(r, "l1", [[524, 112], [464, 50], [376, 34], [296, 62]], 62),
      blade(r, "l2", [[560, 80], [548, 10], [500, -40], [440, -56]], 66),
      blade(r, "l3", [[712, 108], [716, 40], [760, -14], [824, -34]], 72),
      blade(r, "l4", [[640, 84], [628, 20], [640, -30], [672, -72]], 66),
      stems(),
      beet(r, "back", 724, 312, 108, 30),
      beet(r, "front", 532, 266, 130, -28),
      half(r, 652, 466, 124),
    ].join("");
  },
};

export default art;

function stems() {
  const run = [
    [[540, 160], [530, 120], [524, 100]], [[552, 160], [558, 100], [560, 72]], [[568, 164], [604, 110], [636, 78]],
    [[718, 220], [706, 150], [712, 96]], [[732, 222], [724, 140], [666, 76]],
  ];
  return ink(run.map((s) => brush(s, [21, 11])).join(""), INK.carmin) + ink(run.map((s) => brush(s.map(([x, y]) => [x - 3, y]), [6, 4])).join(""), INK.rosa);
}

function blade(r, id, midrib, width) {
  const half = (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.72))), 0.82) * (t < 0.12 ? 0.3 + t * 5 : 1);
  const b = leaf(midrib, half, { steps: 60, wave: 4, waves: 4, phase: width });
  return [
    ink(b.d, INK.hoja),
    ink(b.halfD(1), INK.verde),
    ink(brush(midrib, [13, 2]), INK.carmin),
    ink(veins(b, half, { from: 0.18, to: 0.8, count: 4, width: 7, angle: 42, reach: 0.68 }), INK.carmin),
    inside(`beet-leaf-${id}`, b.d, ink(dots(r, 24, [Math.min(midrib[0][0], midrib[3][0]) - 40, Math.min(midrib[0][1], midrib[3][1]) - 30, Math.max(midrib[0][0], midrib[3][0]) + 40, Math.max(midrib[0][1], midrib[3][1]) + 30], [2, 4]), INK.bosque)),
  ].join("");
}

function beet(r, id, cx, cy, R, lean) {
  const c = Math.cos((lean * Math.PI) / 180);
  const s = Math.sin((lean * Math.PI) / 180);
  const P = (x, y, k) => [cx + x * c - y * s, cy + x * s + y * c, k];
  const body = smooth(
    [[0, -0.96], [0.56, -0.86], [0.96, -0.42], [1.02, 0.14], [0.76, 0.66], [0.32, 0.94], [0.06, 1.16, 1], [-0.3, 0.96], [-0.76, 0.66], [-1.02, 0.14], [-0.96, -0.42], [-0.56, -0.86]].map(([x, y, k]) => P(x * R, y * R, k)),
  );
  const rings = [-0.56, -0.18, 0.24, 0.62].map((y) => brush([P(-R * 1.05, y * R - 8), P(-R * 0.2, y * R + 14), P(R * 0.5, y * R + 6)], (t) => 6 * Math.sin(Math.PI * t) + 0.6, 20)).join("");
  return [
    // the long thin tail
    ink(brush([P(0, R * 1.05).slice(0, 2), P(R * 0.08, R * 1.5).slice(0, 2), P(-R * 0.22, R * 1.82).slice(0, 2), P(-R * 0.1, R * 2.1).slice(0, 2)], [R * 0.17, 2], 24), INK.vino),
    ink(body, INK.ciruela),
    inside(
      `beet-${id}`,
      body,
      mixed(smooth(oval(cx - R * 0.14, cy - R * 0.16, R * 0.95, R * 0.92, { count: 12, r })), INK.carmin, INK.violeta, 0.34) +
        ink(rings, INK.ciruela, 'opacity="0.75"') +
        ink(glint(r, cx, cy, R, R, { from: 170, to: 248, at: 0.72, count: 34, size: 4.6 }), INK.rosa) +
        ink(dots(r, 70, [cx - R, cy - R, cx + R, cy + R], [1.8, 3.4], (x, y) => Math.max(0, (x - cx) / R + (y - cy) / R - 0.2)), INK.ciruela),
    ),
  ].join("");
}

function half(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.93, { count: 12, jitter: 0.018, r }));
  return [
    ink(brush([[cx - 4, cy + R * 0.86], [cx + 6, cy + R * 1.24], [cx - 14, cy + R * 1.5]], [19, 2], 16), INK.vino),
    ink(ring(1, 14, 22), INK.ciruela),
    mixed(ring(1), INK.carmin, INK.violeta, 0.34),
    ink(ring(0.89), INK.carmin),
    ...[0.72, 0.52, 0.32].map((f) => ink(ring(f + 0.05), INK.rosa) + ink(ring(f - 0.02), INK.carmin)),
    ink(ring(0.11), INK.rosa),
  ].join("");
}
