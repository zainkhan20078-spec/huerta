// Higo seco: flat, buff, wrinkled figs dusted with their own sugar, threaded on
// a reed as they are dried, and one opened on its amber seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";

const FIG = [[0, -92, 1], [20, -66], [66, -46], [98, -4], [92, 42], [56, 70], [4, 78], [-52, 70], [-92, 40], [-98, -6], [-66, -46], [-20, -66]];

const art = {
  ground: INK.cobalto,
  draw(r) {
    return [
      ink(brush([[360, 30], [520, 122], [660, 208], [840, 250]], () => 13), INK.paja),
      fig(r, "a", [462, 104], 26, 0.94),
      fig(r, "b", [592, 176], 30, 1.02),
      fig(r, "c", [732, 238], 14, 1.04),
      fig(r, "d", [520, 344], -20, 1.14),
      half(r, [694, 436], 14),
    ].join("");
  },
};

export default art;

function fig(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(FIG));
  const creases = [[[0, -76], [-44, -20], [-58, 40]], [[2, -74], [-8, -6], [-20, 62]], [[4, -74], [40, -14], [44, 56]], [[8, -72], [66, -30], [80, 22]]]
    .map((line) => brush(P(line), (t) => 11 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.06)), 20))
    .join("");
  const box = [at[0] - 110, at[1] - 100, at[0] + 110, at[1] + 90];
  return [
    ink(smooth(P(FIG.map(([x, y, c]) => [x + 12, y + 18, c]))), INK.key, 'opacity="0.42"'),
    ink(body, INK.cuero),
    inside(
      `fig-${id}`,
      body,
      ink(smooth(P(FIG.map(([x, y, c]) => [x * 0.92 - 9, y * 0.92 - 8, c]))), INK.arcilla) +
        ink(creases, INK.cuero) +
        // sugar come to the surface
        ink(dots(r, 90, box, [1.8, 4.4], (x, y) => Math.max(0, 1 - Math.hypot(x - at[0] + 30, y - at[1] + 20) / 78)), INK.cream),
    ),
    ink(brush(P([[0, -86], [-2, -104], [8, -118]]), [16, 11]), INK.cuero),
  ].join("");
}

function half(r, at, rot) {
  const P = (pts, f = 1) => place(pts.map(([x, y, c]) => [x * f, y * f, c]), at, rot, 1.14);
  const flesh = smooth(P(FIG, 0.84));
  let fibres = "";
  let seeds = "";
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    fibres += brush(P([[Math.cos(a) * 66, Math.sin(a) * 52 + 4], [Math.cos(a) * 30, Math.sin(a) * 24 + 8], [Math.cos(a + 0.3) * 8, Math.sin(a) * 6 + 6]]), [6, 1.5], 8);
  }
  for (let i = 0; i < 130; i++) {
    const a = r() * Math.PI * 2;
    const d = 8 + Math.sqrt(r()) * 56;
    const [[x, y]] = P([[Math.cos(a) * d, Math.sin(a) * d * 0.8 + 6]]);
    seeds += smooth(oval(x, y, 5.2, 4, { count: 6, rot: (a * 180) / Math.PI, r }));
  }
  return [
    ink(smooth(P(FIG.map(([x, y, c]) => [x + 12, y + 18, c]))), INK.key, 'opacity="0.42"'),
    ink(smooth(P(FIG)), INK.arcilla),
    ink(flesh, INK.paja),
    inside("figflesh", flesh, ink(smooth(P(FIG, 0.62)), INK.teja) + ink(fibres, INK.oro) + ink(seeds, INK.paja) + ink(smooth(P([[0, -20], [14, 2], [8, 26], [-10, 24], [-16, 0]])), INK.ladrillo)),
    ink(brush(P([[0, -86], [-2, -104], [8, -118]]), [15, 10]), INK.cuero),
  ].join("");
}
