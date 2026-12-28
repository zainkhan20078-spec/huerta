// Nectarina: the peach without the down, hard-shining dark red with gold breaking
// through, a small point at its tip. Two whole, and two slices off a third.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, oval } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, stroke, swell } from "../fruit-kit.mjs";

const BODY = [
  [0, -108], [42, -128], [96, -114], [130, -64], [136, 4], [112, 66], [64, 112], [20, 126], [4, 142, 1], [-24, 124],
  [-72, 108], [-118, 62], [-136, -2], [-128, -68], [-92, -116], [-40, -130],
];

// a slice seen flat: the skin round the outside, the hollow of the stone along the inner edge
const SLICE = [[-112, -34, 1], [-76, 22], [-30, 52], [26, 56], [78, 32], [112, -22, 1], [58, -20], [22, -2], [-20, -4], [-60, -22]];

const art = {
  ground: INK.salvia,
  draw(r) {
    return [
      foliage([[604, 92], [520, 30], [420, 30], [318, 96]], pointed(44, 0.85), { side: -1, width: 5, teeth: 1.2, toothCount: 26, angle: 36 }),
      foliage([[612, 88], [684, 4], [770, -22], [870, 0]], pointed(42, 0.85), { side: 1, width: 5, teeth: 1.2, toothCount: 26, angle: 36 }),
      nectarine(r, "back", [736, 178], 22, 0.94),
      nectarine(r, "front", [538, 222], -16, 1.08),
      stroke([[560, 112], [566, 82], [592, 66]], [15, 11], INK.nogal),
      slice(r, [608, 436], -24, 1.12),
      slice(r, [714, 496], 14, 1.12),
    ].join("");
  },
};

export default art;

function nectarine(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const box = [at[0] - 150 * scale, at[1] - 150 * scale, at[0] + 150 * scale, at[1] + 150 * scale];
  return mould(`nectarine-${id}`, BODY, { at, rot, scale, shade: INK.vino, lit: INK.carmin, f: 0.92, dx: -14, dy: -14 }, [
    ink(P.d(oval(-56, 38, 68, 62, { count: 13, jitter: 0.26, r })), INK.teja),
    ink(P.d(oval(-66, 50, 38, 34, { count: 11, jitter: 0.3, r })), INK.oro),
    ink(dots(r, 150, box, [1.8, 4], (x, y) => Math.max(0, 1 - Math.hypot(x - at[0] + 40 * scale, y - at[1] - 34 * scale) / (130 * scale))), INK.naranja),
    ink(dots(r, 70, box, [1.5, 2.6]), INK.paja),
    ink(P.d(oval(50, -28, 54, 80, { count: 13, rot: 24, jitter: 0.18, r })), INK.granate),
    ink(swell(P([[2, -112], [38, -50], [36, 40], [6, 140]]), 10), INK.vino),
    ink(swell(P([[12, -100], [48, -48], [46, 36], [20, 116]]), 3), INK.coral),
    // a skin this smooth takes a hard light
    ink(glint(r, at[0], at[1], 134 * scale, 126 * scale, { from: 184, to: 262, at: 0.73, count: 46, size: 4.8, rot }), INK.rosa),
    ink(glint(r, at[0], at[1], 134 * scale, 126 * scale, { from: 204, to: 244, at: 0.73, count: 14, size: 5.4, band: 0.06, rot }), INK.paper),
  ].join(""));
}

function slice(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const flesh = SLICE.map(([x, y, c]) => [x * 0.9, y * 0.84 - 2, c]);
  let rays = "";
  for (let i = 0; i < 9; i++) {
    const u = -74 + i * 18.5;
    rays += brush(P([[u * 0.7, -6 - Math.abs(u) * 0.12], [u * 0.92, 14 - Math.abs(u) * 0.2]]), [11, 1.5], 8);
  }
  return [
    drop(SLICE, at, rot, scale, INK.vino, 9, 16),
    ink(P.d(SLICE), INK.carmin),
    ink(P.d(flesh), INK.paja),
    ink(rays, INK.rojo),
    ink(swell(P([[-90, -27], [-40, -12], [2, -8], [46, -10], [90, -25]]), 12), INK.rojo),
  ].join("");
}
