// Ciruela: a purple plum dusted with pale bloom, a seam down one side. A pile of
// them, and a half showing the amber flesh no cherry has.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, oval, smooth } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, polar, stroke, swell } from "../lib/fruit.mjs";

const BODY = [
  [0, -112], [46, -120], [86, -90], [104, -32], [102, 34], [78, 90], [36, 120], [-4, 122], [-48, 114], [-86, 80],
  [-104, 26], [-102, -38], [-80, -94], [-40, -118],
];

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [
      foliage([[624, 72], [540, 8], [446, 10], [360, 90]], pointed(64, 0.72), { side: -1, width: 5, teeth: 2.4, toothCount: 24 }),
      foliage([[640, 70], [696, -12], [776, -32], [868, -8]], pointed(54, 0.72), { side: 1, width: 5, teeth: 2.4, toothCount: 24 }),
      plum(r, "back", [732, 190], 24, 0.98),
      plum(r, "left", [552, 204], -28, 1.02),
      plum(r, "front", [670, 298], -4, 1.1),
      stroke([[666, 184], [658, 140], [624, 74]], [14, 10], INK.nogal),
      half(r, [604, 462], -24, 0.98),
    ].join("");
  },
};

export default art;

function plum(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const box = [at[0] - 120 * scale, at[1] - 130 * scale, at[0] + 120 * scale, at[1] + 130 * scale];
  const [bx, by] = P.point(-46, -36);
  return [
    mould(`plum-${id}`, BODY, { at, rot, scale, shade: INK.ciruela, lit: INK.vino, f: 0.92, dx: -14, dy: -13 }, [
      ink(P.d(oval(-30, -20, 54, 78, { count: 13, rot: 22, jitter: 0.14, r })), INK.granate),
      // the bloom: a blue-grey dust, rubbed off in places
      ink(smooth(oval(bx, by, 30 * scale, 50 * scale, { count: 13, rot: rot + 34, jitter: 0.18, r })), INK.violeta, 'opacity="0.6"'),
      ink(dots(r, 80, box, [1.5, 2.4], (x, y) => Math.max(0, 1 - Math.hypot(x - bx, (y - by) * 0.86) / (68 * scale))), INK.violeta),
      ink(dots(r, 18, box, [1.5, 2.2], (x, y) => Math.max(0, 1 - Math.hypot(x - bx, (y - by) * 0.86) / (48 * scale))), INK.lila),
      ink(swell(P([[2, -114], [36, -54], [34, 46], [2, 122]]), 10), INK.ciruela),
      ink(swell(P([[13, -100], [46, -52], [45, 42], [18, 106]]), 4), INK.carmin),
    ].join("")),
    ink(disc(r, ...P.point(0, -108), 13 * scale, 7 * scale, { rot }), INK.siena),
  ].join("");
}

function half(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const [x, y] = at;
  const spoke = polar(x, y, 66 * scale, 82 * scale);
  let fibres = "";
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * 360 + r() * 8;
    fibres += brush([spoke(a, 0.56), spoke(a, 1 + r() * 0.18)], [8, 1.5], 8);
  }
  const stone = [[0, -56, 1], [22, -34], [32, 4], [20, 40], [0, 56], [-20, 40], [-32, 4], [-22, -34]];
  return [
    drop(BODY, at, rot, scale, INK.ciruela, 12, 19),
    ink(P.d(BODY), INK.vino),
    ink(P.d(BODY.map(([px, py]) => [px * 0.89, py * 0.9])), INK.oro),
    ink(P.d(BODY.map(([px, py]) => [px * 0.66, py * 0.68])), INK.paja),
    ink(fibres, INK.oro),
    ink(smooth(oval(x, y, 41 * scale, 63 * scale, { count: 12, rot, jitter: 0.05, r })), INK.teja),
    ink(P.d(stone), INK.siena),
    ink(swell(P([[-4, -44], [-12, 0], [-2, 44]]), 6), INK.nogal),
    ink(swell(P([[12, -30], [18, 2], [10, 28]]), 5), INK.cuero),
  ].join("");
}
