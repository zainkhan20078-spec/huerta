// Ciruela pasa: big black wrinkled prunes tipped out of a brown paper bag, one
// opened on its stone.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";

const PRUNE = [[0, -96], [46, -84], [74, -44], [70, 4], [78, 44], [50, 82], [6, 100], [-40, 86], [-70, 52], [-66, 8], [-76, -34], [-48, -80]];

const art = {
  ground: INK.rosa,
  draw(r) {
    return [
      bag(),
      prune(r, "a", [604, 236], 34, 0.86),
      prune(r, "b", [724, 250], -16, 0.9),
      bagLip(),
      prune(r, "c", [502, 330], -48, 1.0),
      prune(r, "d", [656, 358], 12, 1.06),
      prune(r, "e", [782, 420], 52, 0.94),
      half(r, [570, 482], -62),
    ].join("");
  },
};

export default art;

/** The bag lies on its side, its mouth gaping down to the left. */
function bag() {
  const paper = smooth([[528, 160, 1], [520, -40, 1], [880, -40, 1], [884, 290, 1], [760, 300, 1], [668, 262]]);
  const mouth = smooth([[528, 160, 1], [612, 130], [724, 170], [794, 246], [760, 300, 1], [668, 262], [588, 214]]);
  return [
    ink(paper, INK.canela),
    inside(
      "bag",
      paper,
      ink(smooth([[700, -40], [880, -40], [884, 290], [790, 240], [748, 90]]), INK.cuero) +
        ink([[[560, -30], [600, 60], [590, 140]], [[650, -30], [640, 70], [700, 160]], [[700, -30], [760, 80], [860, 130]], [[560, 80], [640, 110], [720, 90]]].map((l) => brush(l, (t) => 9 * Math.sin(Math.PI * t), 24)).join(""), INK.cuero) +
        ink(brush([[546, 110], [576, 40], [548, -10]], (t) => 16 * Math.sin(Math.PI * t), 24), INK.arcilla),
    ),
    ink(mouth, INK.nogal),
  ].join("");
}

function bagLip() {
  return ink(brush([[528, 160], [586, 222], [668, 266], [760, 300]], (t) => 12 + 14 * Math.sin(Math.PI * t), 40), INK.arcilla);
}

function creases(P) {
  return [[[-30, -76], [4, -30], [-24, 20], [8, 80]], [[34, -66], [18, -20], [52, 16], [34, 60]], [[-56, -24], [-30, 8], [-50, 46]], [[2, -88], [22, -56]], [[-8, 30], [14, 46], [2, 70]]]
    .map((line) => brush(P(line), (t) => 13 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.06)), 24))
    .join("");
}

function prune(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(PRUNE));
  return [
    ink(smooth(P(PRUNE.map(([x, y]) => [x + 10, y + 17]))), INK.key, 'opacity="0.3"'),
    ink(body, INK.key),
    inside(
      `prune-${id}`,
      body,
      ink(smooth(P(PRUNE.map(([x, y]) => [x * 0.9 - 10, y * 0.92 - 9]))), INK.ciruela) +
        ink(creases(P), INK.key) +
        // wrinkled skin catches the light in short broken strokes
        ink(brush(P([[-46, -30], [-40, -56], [-18, -74]]), (t) => 13 * Math.sin(Math.PI * t), 16) + brush(P([[-12, -52], [8, -34]]), (t) => 9 * Math.sin(Math.PI * t), 10) + brush(P([[-46, 22], [-34, 48]]), (t) => 8 * Math.sin(Math.PI * t), 10), INK.violeta) +
        ink(dots(r, 14, [at[0] - 70, at[1] - 90, at[0] + 30, at[1] + 10], [1.8, 3]), INK.lila),
    ),
  ].join("");
}

function half(r, at, rot) {
  const P = (pts, f = 1) => place(pts.map(([x, y]) => [x * f, y * f]), at, rot, 0.96);
  const flesh = smooth(P(PRUNE, 0.82));
  const stone = smooth(P([[0, -46], [20, -24], [24, 10], [12, 40], [0, 52], [-12, 40], [-24, 10], [-20, -24]]));
  return [
    ink(smooth(P(PRUNE.map(([x, y]) => [x + 10, y + 17]))), INK.key, 'opacity="0.3"'),
    ink(smooth(P(PRUNE)), INK.key),
    ink(flesh, INK.teja),
    inside("pflesh", flesh, ink(smooth(P(PRUNE, 0.6)), INK.ladrillo) + ink(dots(r, 40, [at[0] - 80, at[1] - 90, at[0] + 80, at[1] + 90], [2, 4]), INK.oro)),
    ink(stone, INK.canela),
    inside("pstone", stone, ink(brush(P([[-6, -34], [-10, 6], [-2, 38]]), (t) => 14 * Math.sin(Math.PI * t), 16), INK.arcilla) + ink(brush(P([[6, -36], [8, 0], [2, 40]]), (t) => 5 * Math.sin(Math.PI * t), 16), INK.siena)),
  ].join("");
}
