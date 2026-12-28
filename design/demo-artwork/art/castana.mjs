// Castaña: glossy, flat-sided nuts with a pale base and a tuft at the point, one
// still in its split spiny husk and one scored ready to roast.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, place, smooth } from "../lib/shapes.mjs";

const NUT = [[0, -86, 1], [42, -58], [86, -18], [96, 26], [72, 60], [30, 76], [-30, 76], [-72, 60], [-96, 26], [-86, -18], [-42, -58]];

const art = {
  ground: INK.cielo,
  draw(r) {
    return [
      husk(r, [644, 176], 188),
      nut("in1", [590, 190], -24, 0.92),
      nut("in2", [712, 178], 26, 0.9),
      nut("a", [478, 318], -18, 1.06),
      scored([678, 388], 14, 1.14),
      nut("b", [560, 488], 30, 0.96),
      nut("c", [778, 500], -34, 0.9),
    ].join("");
  },
};

export default art;

/** The burr: a split green shell bristling all round, pale and felted inside. */
function husk(r, [cx, cy], R) {
  let spikes = "";
  let light = "";
  for (let i = 0; i < 150; i++) {
    const a = r() * Math.PI * 2;
    const f = 0.82 + r() * 0.18;
    const from = [cx + Math.cos(a) * R * f * 0.92, cy + Math.sin(a) * R * f * 0.74];
    const len = 34 + r() * 30;
    const d = a + (r() - 0.5) * 0.9;
    const spike = brush([from, [from[0] + Math.cos(d) * len, from[1] + Math.sin(d) * len]], [7, 0.8], 2);
    if (i % 3) spikes += spike;
    else light += spike;
  }
  const oval = (f, g) => smooth(Array.from({ length: 12 }, (_, i) => [cx + Math.cos((i / 12) * Math.PI * 2) * R * f, cy + Math.sin((i / 12) * Math.PI * 2) * R * g]));
  return [ink(spikes, INK.aceite), ink(oval(0.9, 0.72), INK.oliva), ink(light, INK.lima), ink(oval(0.72, 0.56), INK.paja), ink(oval(0.62, 0.47), INK.cream)].join("");
}

function body(id, P, shell) {
  const d = smooth(P(NUT));
  return [
    ink(smooth(P(NUT.map(([x, y, c]) => [x + 10, y + 16, c]))), INK.key, 'opacity="0.3"'),
    ink(d, INK.nogal),
    inside(
      `chest-${id}`,
      d,
      ink(smooth(P(NUT.map(([x, y, c]) => [x * 0.9 - 10, y * 0.9 - 8, c]))), INK.siena) +
        shell +
        ink(brush(P([[-58, 6], [-44, -30], [-12, -52]]), (t) => 14 * Math.sin(Math.PI * t), 24), INK.coral) +
        // the matt base
        ink(smooth(P([[-100, 34], [-46, 40], [0, 36], [46, 40], [100, 34], [72, 96], [-72, 96]])), INK.arcilla),
    ),
    ink([-12, 0, 12].map((x) => brush(P([[x * 0.3, -80], [x, -104]]), [7, 1], 4)).join(""), INK.paja),
  ].join("");
}

function nut(id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  return body(id, P, ink([-48, -22, 6, 34, 56].map((x) => brush(P([[x * 0.1, -78], [x * 0.9, -20], [x, 40]]), (t) => 4 * Math.sin(Math.PI * t), 16)).join(""), INK.nogal));
}

/** Cut crosswise before roasting; the cream flesh shows as the skin curls back. */
function scored(at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const slit = (a, b, w) => brush(P([a, [(a[0] + b[0]) / 2 + 6, (a[1] + b[1]) / 2 - 6], b]), (t) => w * Math.sin(Math.PI * (0.04 + t * 0.92)), 24);
  return body("scored", P, ink(slit([-56, -30], [52, 26], 40) + slit([44, -40], [-44, 24], 32), INK.nogal) + ink(slit([-50, -27], [46, 23], 26) + slit([38, -35], [-38, 20], 20), INK.cream) + ink(slit([-38, -20], [34, 18], 8), INK.paja));
}
