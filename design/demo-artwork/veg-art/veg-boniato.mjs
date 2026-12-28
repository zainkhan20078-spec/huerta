// Boniato: lumpy, uneven roots that taper into a stringy tail, dusky rose outside. One is broken
// open to show the orange flesh.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";
import { lifted, mixed, pip, plated } from "../veg-lib.mjs";

// blunt and knobbed at the stem end, drawn out to the tail
const ROOT = [
  [-222, -16], [-200, -64], [-142, -84], [-94, -72], [-30, -106], [50, -100], [112, -66], [176, -48], [276, -4, 1],
  [184, 20], [128, 56], [62, 62], [18, 96], [-60, 100], [-128, 70], [-196, 58],
];

const art = {
  ground: INK.bosque,
  draw(r) {
    return [
      root(r, "back", [698, 176], 52, 0.9),
      root(r, "front", [500, 208], -26, 1.06),
      cut(r, [634, 444], -16),
    ].join("");
  },
};

export default art;

function root(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(ROOT));
  const box = [at[0] - 290 * scale, at[1] - 210 * scale, at[0] + 290 * scale, at[1] + 210 * scale];
  // the knots where rootlets grew: short, shallow and lying every which way
  let scars = "";
  for (const [x, y, len, tilt] of [[-168, -20, 30, 24], [-96, 42, 26, -40], [-48, -56, 34, 12], [22, 8, 24, 62], [66, 56, 30, -14], [110, -34, 26, 34], [-132, 8, 20, -66], [-8, 70, 22, 8], [150, 8, 24, -30]]) {
    const E = (pts) => place(pts, P([[x, y]])[0], rot + tilt);
    scars += brush(E([[-len / 2, 2], [0, -5], [len / 2, 1]]), (t) => 7 * Math.sin(Math.PI * t) + 0.6, 14);
  }
  let hairs = "";
  for (const [x, y, dx, dy] of [[272, -4, 52, -6], [258, -6, 34, 26], [240, -14, 22, -30], [-214, -30, -30, -18], [-218, 8, -34, 8], [96, 72, 8, 30]]) {
    hairs += brush(P([[x, y], [x + dx * 0.55, y + dy * 0.35], [x + dx, y + dy]]), [8, 1.4], 10);
  }
  return [
    ink(hairs, INK.rosa),
    plated(
      `boniato-${id}`,
      body,
      INK.vino,
      mixed(smooth(P(lifted(ROOT, 0.95, 0.87, -9, -12))), INK.coral, INK.violeta, 0.24) +
        ink(smooth(P(oval(-76, -48, 58, 24, { count: 11, jitter: 0.3, r }))) + smooth(P(oval(34, -54, 46, 20, { count: 11, jitter: 0.3, r }))), INK.rosa, 'opacity="0.6"') +
        ink(dots(r, 150, box, [1.8, 3.6]), INK.vino) +
        ink(dots(r, 70, box, [1.6, 3]), INK.paja, 'opacity="0.8"') +
        ink(scars, INK.vino, 'opacity="0.8"'),
    ),
  ].join("");
}

/** A broken-off end seen face on: thin skin, a pale ring and orange flesh. */
function cut(r, [cx, cy], rot) {
  const P = (pts) => place(pts, [cx, cy], rot);
  const stub = smooth(P([[0, -100], [86, -92], [160, -52], [244, -34, 1], [180, 10], [110, 76], [0, 100]]));
  const face = (f, dx = 0) => smooth(P(oval(dx, 0, 80 * f, 102 * f, { count: 12, jitter: 0.035, r })));
  let strings = "";
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2;
    const d = 0.2 + r() * 0.5;
    strings += brush(P([[Math.cos(a) * 62 * d, Math.sin(a) * 80 * d], [Math.cos(a) * 68 * (d + 0.14), Math.sin(a) * 88 * (d + 0.14)]]), [7, 2], 6);
  }
  let milk = "";
  for (let i = 0; i < 9; i++) {
    const [[x, y]] = P([[(r() - 0.5) * 80, (r() - 0.5) * 100]]);
    milk += pip(x, y, 3.4, 3);
  }
  return [
    mixed(stub, INK.coral, INK.violeta, 0.24),
    inside("stub", stub, ink(smooth(P([[-20, 34], [120, 44], [256, -34], [256, 130], [-20, 140]])), INK.vino) + ink(dots(r, 60, [cx - 20, cy - 110, cx + 250, cy + 110], [1.8, 3.4]), INK.vino)),
    ink(face(1), INK.vino),
    ink(face(0.9), INK.cream),
    ink(face(0.8), INK.naranja),
    ink(face(0.5, -5), INK.oro),
    ink(strings, INK.paja),
    ink(milk, INK.cream),
  ].join("");
}
