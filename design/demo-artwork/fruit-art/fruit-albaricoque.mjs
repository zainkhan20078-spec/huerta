// Albaricoque: small, velvety, yellow-orange with a freckled red cheek and a deep
// seam, on its own twig. One split open falls clean off a smooth almond of a stone.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, stroke, swell } from "../fruit-kit.mjs";

const BODY = [
  [0, -78], [36, -90], [72, -70], [90, -24], [88, 30], [64, 70], [32, 86], [0, 82], [-32, 86], [-64, 70], [-86, 30],
  [-88, -24], [-70, -70], [-36, -90],
];

const art = {
  ground: INK.violeta,
  draw(r) {
    const leaf = (midrib, width, side) => foliage(midrib, pointed(width, 0.66), { side, width: 5, teeth: 1.4, toothCount: 22 });
    return [
      leaf([[612, 82], [536, 18], [448, 16], [364, 92]], 72, -1),
      leaf([[700, 74], [724, 0], [790, -40], [884, -34]], 62, 1),
      leaf([[744, 80], [810, 110], [846, 176], [840, 260]], 58, 1),
      stroke([[870, 40], [760, 80], [660, 76], [560, 108], [496, 100]], [24, 11], INK.nogal),
      stroke([[560, 106], [554, 136], [560, 168]], [13, 10], INK.nogal),
      stroke([[682, 76], [680, 110], [690, 140]], [13, 10], INK.nogal),
      stroke([[768, 80], [778, 160], [762, 238]], [12, 9], INK.nogal),
      apricot(r, "a", [536, 244], -10, 1.1),
      apricot(r, "b", [694, 222], 12, 1.16),
      apricot(r, "c", [742, 340], -6, 1.04),
      halved(r, [568, 456], -18, 1.08),
      halved(r, [722, 496], 24, 1.08, true),
    ].join("");
  },
};

export default art;

function apricot(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const [cx, cy] = P.point(44, -18);
  const box = [at[0] - 100 * scale, at[1] - 100 * scale, at[0] + 100 * scale, at[1] + 100 * scale];
  return [
    mould(`apricot-${id}`, BODY, { at, rot, scale, shade: INK.teja, lit: INK.oro, f: 0.92, dx: -12, dy: -12 }, [
      ink(disc(r, cx, cy, 52 * scale, 62 * scale, { jitter: 0.2, count: 13, rot: 30 }), INK.naranja),
      ink(dots(r, 110, box, [1.8, 4], (x, y) => Math.max(0, 1 - Math.hypot(x - cx, y - cy) / (86 * scale))), INK.teja),
      ink(dots(r, 34, box, [1.6, 3], (x, y) => Math.max(0, 1 - Math.hypot(x - cx, y - cy) / (60 * scale))), INK.rojo),
      // the seam: a dark groove, its far wall catching the light
      ink(swell(P([[-2, -80], [-36, -36], [-42, 24], [-14, 82]]), 9), INK.teja),
      ink(swell(P([[6, -74], [-24, -34], [-30, 22], [-6, 74]]), 4), INK.paja),
      ink(glint(r, at[0], at[1], 88 * scale, 86 * scale, { from: 178, to: 252, at: 0.72, count: 26, size: 4 }), INK.paja),
    ].join("")),
    ink(disc(r, ...P.point(0, -76), 13 * scale, 7 * scale, { rot }), INK.siena),
  ].join("");
}

/** A half lying face up: the hollow, and in one of the two the stone still in it. */
function halved(r, at, rot, scale, empty = false) {
  const P = frame(at, rot, scale);
  const stone = smooth(P([[0, -46, 1], [24, -28], [31, 6], [18, 36], [0, 46], [-20, 34], [-31, 4], [-24, -28]]));
  return [
    drop(BODY, at, rot, scale, INK.siena, 9, 14),
    ink(P.d(BODY), INK.teja),
    ink(P.d(BODY.map(([x, y]) => [x * 0.9, y * 0.9])), INK.naranja),
    ink(P.d(BODY.map(([x, y]) => [x * 0.68, y * 0.7])), INK.oro),
    ink(smooth(oval(at[0], at[1], 34 * scale, 50 * scale, { count: 11, rot, jitter: 0.03, r })), INK.teja),
    empty
      ? ink(swell(P([[-16, -30], [-24, 6], [-6, 34]]), 7), INK.paja)
      : [ink(stone, INK.nogal), ink(smooth(P([[-2, -38], [18, -22], [22, 4], [10, 26], [-6, 30], [-20, 8], [-18, -20]])), INK.cuero), ink(swell(P([[-2, -34], [4, 0], [0, 38]]), 4), INK.arcilla)].join(""),
  ].join("");
}
