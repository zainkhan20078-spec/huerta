// Almendra Marcona: broad, flat and nearly heart-shaped, unlike any other almond.
// Some still in their ridged brown skin, which says "almond" at once, some peeled
// as the invoice sells them, and one whole in its pocked shell.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";

const KERNEL = [
  [0, -112, 1], [30, -86], [66, -46], [84, 8], [76, 60], [44, 94], [0, 106], [-46, 92], [-76, 56], [-82, 4], [-62, -48], [-28, -88],
];

const art = {
  ground: INK.petroleo,
  draw(r) {
    return [
      shell(r, [712, 138], 36, 1.22),
      skinned(r, "s1", [402, 160], -54, 1.06),
      peeled(r, "p1", [556, 126], -14, 1.04),
      skinned(r, "s2", [700, 318], 38, 1.14),
      peeled(r, "p2", [520, 300], -40, 1.16),
      skinned(r, "s3", [724, 482], -26, 1.04),
      peeled(r, "p3", [590, 456], 20, 1.14),
    ].join("");
  },
};

export default art;

const shadow = (at, rot, scale) => ink(smooth(place(KERNEL, [at[0] + 14, at[1] + 20], rot, scale)), INK.key, 'opacity="0.55"');
const inner = (dx, dy, f) => KERNEL.map(([x, y, c]) => [x * f + dx, y * f + dy, c]);
const around = (at, pad) => [at[0] - pad, at[1] - pad, at[0] + pad, at[1] + pad];

function peeled(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(KERNEL));
  const veins = [-44, -4, 40]
    .map((x) => brush(P([[x * 0.1, -96], [x * 0.85, -34], [x, 28], [x * 0.7, 84]]), (t) => 4.5 * Math.sin(Math.PI * t), 24))
    .join("");
  return [
    shadow(at, rot, scale),
    ink(body, INK.canela),
    inside(
      `kernel-${id}`,
      body,
      ink(smooth(P(inner(-13, -9, 0.95))), INK.cream) + ink(veins, INK.canela) + ink(dots(r, 34, around(at, 100), [1.6, 3]), INK.canela),
    ),
  ].join("");
}

function skinned(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(KERNEL));
  const lines = [-62, -36, -12, 12, 36, 62]
    .map((x) => brush(P([[x * 0.08, -100], [x * 0.78, -40], [x, 26], [x * 0.68, 88]]), (t) => 7 * Math.sin(Math.PI * t), 24))
    .join("");
  return [
    shadow(at, rot, scale),
    ink(body, INK.siena),
    inside(`skin-${id}`, body, ink(smooth(P(inner(-13, -9, 0.95))), INK.cuero) + ink(lines, INK.nogal) + ink(dots(r, 110, around(at, 100), [1.8, 3.4]), INK.canela)),
  ].join("");
}

function shell(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(KERNEL));
  return [
    shadow(at, rot, scale),
    ink(body, INK.cuero),
    inside(
      "shell",
      body,
      ink(smooth(P(inner(-13, -9, 0.95))), INK.canela) +
        // a shell is pricked all over with small pores
        ink(dots(r, 300, around(at, 130), [1.8, 3.2]), INK.siena),
    ),
    ink(brush(P([[0, -104], [22, -34], [20, 40], [2, 100]]), (t) => 11 * Math.sin(Math.PI * t), 40), INK.siena),
    ink(brush(P([[-8, -96], [10, -30], [8, 40], [-8, 96]]), (t) => 6 * Math.sin(Math.PI * t), 40), INK.paja),
  ].join("");
}
