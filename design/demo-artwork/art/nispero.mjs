// Níspero: a tight cluster of little apricot-coloured loquats in a rosette of long,
// deeply ribbed leaves. One is split to show its two or three great glossy stones.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, leaf, smooth, star, veins } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, pip, shrink, stroke } from "../lib/fruit.mjs";

// narrow at the stalk, full below
const BODY = [[0, -76], [28, -66], [46, -36], [62, 0], [60, 40], [36, 68], [0, 76], [-36, 68], [-60, 40], [-62, 0], [-46, -36], [-28, -66]];

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [
      blade([[646, 122], [540, 62], [428, 68], [328, 138]], 66),
      blade([[650, 116], [590, 30], [500, -10], [402, -20]], 58),
      blade([[662, 114], [690, 34], [750, -22], [842, -38]], 62),
      blade([[668, 126], [762, 96], [822, 138], [850, 232]], 58),
      blade([[646, 126], [590, 150], [502, 160], [424, 228]], 46),
      stroke([[668, 30], [664, 80], [660, 132]], [26, 18], INK.cuero),
      loquat(r, "a", [578, 182], 38, 0.94),
      loquat(r, "b", [746, 180], -38, 0.92),
      loquat(r, "c", [662, 200], -2, 0.98),
      loquat(r, "d", [526, 276], 30, 0.98),
      loquat(r, "e", [786, 270], -32, 0.98),
      loquat(r, "f", [610, 316], 14, 1.08),
      loquat(r, "g", [722, 322], -16, 1.06),
      split(r, [650, 478], -68),
    ].join("");
  },
};

export default art;

/** The corrugated leaf: parallel veins cut deep, with saw teeth toward the tip. */
function blade(midrib, width) {
  const half = (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.92))), 0.85);
  const b = leaf(midrib, half, { teeth: 4, toothCount: 16, steps: 110 });
  return [
    ink(b.d, INK.verde),
    ink(b.halfD(1), INK.bosque),
    ink(veins(b, half, { from: 0.08, to: 0.86, count: 9, width: 7, angle: 42, reach: 0.94, curve: 0.28 }), INK.salvia, 'opacity="0.85"'),
    ink(brush(midrib, [12, 2]), INK.lima),
  ].join("");
}

function loquat(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const box = [at[0] - 70 * scale, at[1] - 80 * scale, at[0] + 70 * scale, at[1] + 80 * scale];
  const eye = P.point(2, 60);
  return [
    // a thin shadow parts each fruit from the ones behind
    drop(BODY, at, rot, scale, INK.ladrillo, -5, 5),
    mould(`loquat-${id}`, BODY, { at, rot, scale, shade: INK.teja, lit: INK.oro, f: 0.9, dx: -9, dy: -10 }, [
      ink(P.d([[18, -40], [50, 6], [40, 46], [6, 60], [-6, 26], [0, -14]]), INK.naranja),
      ink(dots(r, 22, box, [1.8, 3.4]), INK.siena),
      ink(glint(r, at[0], at[1], 58 * scale, 70 * scale, { from: 178, to: 250, at: 0.68, count: 18, size: 4, rot }), INK.paja),
    ].join("")),
    // the dried eye: five sepals closed to a brown star
    ink(smooth(star(eye[0], eye[1], 5, 17 * scale, 7 * scale, 90 + rot, r)), INK.nogal),
  ].join("");
}

function split(r, at, rot) {
  const P = frame(at, rot, 1.34);
  return [
    drop(BODY, at, rot, 1.34, INK.petroleo, 12, 17),
    ink(P.d(BODY), INK.teja),
    ink(P.d(shrink(BODY, 0.88, 0.9)), INK.oro),
    ink(P.d(shrink(BODY, 0.66, 0.66).map(([x, y]) => [x, y + 6])), INK.naranja),
    ink(pip(...P.point(-14, 6), 98, 58, rot - 12) + pip(...P.point(18, 10), 90, 52, rot + 20), INK.nogal),
    ink(pip(...P.point(-18, 4), 58, 30, rot - 12) + pip(...P.point(14, 8), 52, 26, rot + 20), INK.cuero),
    ink(disc(r, ...P.point(-20, -8), 6) + disc(r, ...P.point(12, -2), 6), INK.paja),
    ink(smooth(star(...P.point(0, 70), 5, 14, 6, 90 + rot, r)), INK.nogal),
  ].join("");
}
