// Melón Piel de Sapo: long as a rugby ball and blotched dark and yellow like the toad it
// is named for, with fine seams along it. Two crescent slices show the pale sweet flesh.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, oval } from "../lib/shapes.mjs";
import { disc, frame, mould, pip, stroke, swell } from "../fruit-kit.mjs";

const BODY = [
  [-290, 0, 1], [-260, -62], [-180, -128], [-72, -164], [52, -166], [166, -136], [252, -76], [292, -6, 1], [262, 60],
  [186, 126], [70, 162], [-58, 164], [-174, 132], [-258, 68],
];

const art = {
  ground: INK.naranja,
  draw(r) {
    return [melon(r, [586, 196], 24), slice(r, [586, 446], 12, 1.0), slice(r, [700, 512], -6, 0.86)].join("");
  },
};

export default art;

function melon(r, at, rot) {
  const P = frame(at, rot, 0.98);
  const box = [at[0] - 290, at[1] - 230, at[0] + 290, at[1] + 230];
  let toad = "";
  let gold = "";
  for (let i = 0; i < 46; i++) {
    const [x, y] = [(r() - 0.5) * 540, (r() - 0.5) * 300];
    const blob = P.d(oval(x, y, 9 + r() * 24, 7 + r() * 14, { count: 11, jitter: 0.55, rot: r() * 180, r }));
    if (i % 3) toad += blob;
    else gold += blob;
  }
  const seams = [-118, -74, -26, 26, 76, 120].map((y) => swell(P([[-284, y * 0.06], [-164, y * 0.78], [0, y], [164, y * 0.78], [284, y * 0.06]]), 5)).join("");
  return [
    mould("piel-de-sapo", BODY, { at, rot, scale: 0.98, shade: INK.bosque, lit: INK.aceite, f: 0.93, dx: -14, dy: -16 }, [
      ink(P.d(oval(-40, -44, 180, 76, { count: 15, jitter: 0.2, r })), INK.oliva),
      ink(gold, INK.pera),
      ink(toad, INK.umbria),
      ink(seams, INK.brote, 'opacity="0.55"'),
      ink(dots(r, 420, box, [1.8, 3.6]), INK.umbria),
      ink(dots(r, 120, box, [1.6, 3]), INK.paja),
    ].join("")),
    stroke(P([[-286, 0], [-308, -4], [-322, -20]]), [20, 13], INK.siena),
  ].join("");
}

/** A boat-shaped slice: rind below, pale flesh, the row of pips along the hollow. */
function slice(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const rind = [[-196, -40, 1], [-140, 28], [-58, 76], [30, 88], [114, 62], [172, 8], [198, -52, 1], [130, -20], [52, -2], [-30, -2], [-116, -16]];
  const flesh = [[-178, -36, 1], [-128, 20], [-52, 60], [28, 70], [104, 48], [156, 0], [182, -42, 1], [124, -18], [50, -2], [-30, -2], [-112, -16]];
  const hollow = [[-126, -20, 1], [-70, 6], [-10, 16], [58, 12], [132, -24, 1], [60, -6], [-30, -6], [-84, -12]];
  let seeds = "";
  for (let i = 0; i < 9; i++) {
    const x = -84 + i * 22;
    seeds += pip(...P.point(x, 6 - (x * x) / 700 + (i % 2) * 7), 24 * scale, 11 * scale, rot + 80 + (r() - 0.5) * 50);
  }
  return [
    ink(P.d(rind.map(([x, y, c]) => [x + 10, y + 18, c])), INK.umbria),
    ink(P.d(rind), INK.aceite),
    ink(P.d(rind.map(([x, y, c]) => [x * 0.96, y * 0.9 - 4, c])), INK.lima),
    ink(P.d(flesh), INK.brote),
    ink(P.d(flesh.map(([x, y, c]) => [x * 0.82, y * 0.62 - 6, c])), INK.cream),
    ink(P.d(hollow), INK.paja),
    ink(seeds, INK.cuero),
    ink(disc(r, ...P.point(-110, 22), 5) + disc(r, ...P.point(90, 34), 5), INK.paper),
  ].join("");
}
