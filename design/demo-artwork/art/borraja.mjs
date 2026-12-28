// Borraja, the vegetable of the Ebro: fat bristly stalks, rough leaves and the
// blue star flowers with their black beak.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, place, smooth, spine, veins } from "../lib/shapes.mjs";

const art = {
  ground: INK.ladrillo,
  draw(r) {
    const stalks = [
      [[628, 640], [560, 480], [476, 330], [408, 226]],
      [[690, 640], [706, 470], [750, 320], [800, 228]],
      [[660, 650], [622, 470], [588, 300], [556, 150]],
      [[676, 650], [682, 490], [668, 330], [676, 190]],
    ];
    return [
      rough(r, "a", [[428, 250], [350, 160], [252, 122]], 92),
      rough(r, "b", [[788, 250], [820, 150], [812, 26]], 90),
      rough(r, "c", [[560, 180], [500, 80], [398, -4]], 94),
      rough(r, "d", [[674, 212], [700, 110], [706, -34]], 98),
      ...stalks.map((s, i) => stalk(r, s, i < 2 ? 46 : 60, i)),
      // the flowering head
      ink(brush([[650, 420], [590, 330], [502, 312], [452, 362]], [16, 8]) + brush([[596, 332], [580, 268], [520, 232]], [11, 6]) + brush([[540, 312], [520, 372], [540, 410]], [10, 6]), INK.brote),
      flower(r, [446, 372], 66, 14),
      flower(r, [514, 226], 56, -20),
      flower(r, [546, 420], 48, 36),
      bud([478, 296], -40),
    ].join("");
  },
};

export default art;

function rough(r, id, midrib, width) {
  const half = (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.72))), 0.9);
  const blade = leaf(midrib, half, { wave: 6, waves: 5 });
  const [x, y] = [midrib[1][0], midrib[1][1]];
  return [
    ink(blade.d, INK.verde),
    ink(blade.halfD(1), INK.bosque),
    // the puckered, bristly surface
    inside(`borage-${id}`, blade.d, ink(dots(r, 80, [x - 170, y - 150, x + 170, y + 150], [3, 7]), INK.hoja) + ink(dots(r, 90, [x - 170, y - 150, x + 170, y + 150], [1.6, 2.8]), INK.salvia)),
    ink(brush(midrib, [14, 2]), INK.salvia),
    ink(veins(blade, half, { count: 4, width: 7, angle: 42, reach: 0.75 }), INK.salvia, 'opacity="0.85"'),
  ].join("");
}

/** A thick hollow stalk, furred all round. */
function stalk(r, line, width, i) {
  const w = (t) => width * (1 - t * 0.42);
  let hairs = "";
  for (const p of spine(line, 46)) {
    for (const side of [1, -1]) {
      const edge = [p.x - p.ty * (w(p.t) / 2) * side, p.y + p.tx * (w(p.t) / 2) * side];
      const out = [-p.ty * side + p.tx * 0.7 + (r() - 0.5) * 0.6, p.tx * side + p.ty * 0.7 + (r() - 0.5) * 0.6];
      const len = 10 + r() * 9;
      hairs += brush([edge, [edge[0] + out[0] * len, edge[1] + out[1] * len]], [3.6, 0.8], 2);
    }
  }
  const shape = brush(line, w, 60);
  return [
    ink(hairs, INK.paper),
    ink(shape, INK.brote),
    inside(`hairy${i}`, shape, ink(brush(line.map(([x, y]) => [x + width * 0.26, y]), (t) => w(t) * 0.44, 50), INK.lima) + ink(brush(line.map(([x, y]) => [x - width * 0.12, y]), (t) => w(t) * 0.1, 50), INK.olivo) + ink(dots(r, 40, [Math.min(...line.map((p) => p[0])) - 40, Math.min(...line.map((p) => p[1])), Math.max(...line.map((p) => p[0])) + 40, 620], [1.8, 3.2]), INK.paper)),
  ].join("");
}

/** Five pointed petals, a white eye and the black cone of stamens. */
function flower(r, at, R, rot) {
  const P = (pts) => place(pts, at, rot);
  const petals = [];
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5 - 1.57;
    const q = (ang, f) => [Math.cos(a + ang) * R * f, Math.sin(a + ang) * R * f];
    petals.push(smooth(P([q(0, 0.05), q(-0.56, 0.58), [...q(0, 1.14), 1], q(0.56, 0.58)])));
  }
  const cone = [];
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5 - 1.57 + 0.62;
    cone.push(brush(P([[Math.cos(a) * R * 0.24, Math.sin(a) * R * 0.24], [R * 0.04, R * 0.06], [R * 0.1, R * 0.36]]), [R * 0.17, 2], 10));
  }
  return [
    ink(petals.map((d) => d).join(""), INK.cielo),
    ink([0, 1, 2, 3, 4].map((i) => brush(P([[0, 0], [Math.cos((i * Math.PI * 2) / 5 - 1.57) * R * 0.86, Math.sin((i * Math.PI * 2) / 5 - 1.57) * R * 0.86]]), [R * 0.24, 1])).join(""), INK.cobalto),
    ink(smooth(P([[0, -R * 0.26], [R * 0.24, -R * 0.08], [R * 0.15, R * 0.21], [-R * 0.15, R * 0.21], [-R * 0.24, -R * 0.08]])), INK.paper),
    ink(cone.join(""), INK.key),
    ink(dots(r, 8, [at[0] - R * 0.14, at[1] - R * 0.14, at[0] + R * 0.14, at[1] + R * 0.14], [1.6, 2.6]), INK.paper),
  ].join("");
}

function bud(at, rot) {
  const P = (pts) => place(pts, at, rot);
  return ink(smooth(P([[0, -40, 1], [18, -6], [10, 22], [-10, 22], [-18, -6]])), INK.lila) + ink(smooth(P([[0, 30], [-24, 8], [-12, -14, 1], [-2, 8], [12, -14, 1], [24, 8]])), INK.salvia);
}
