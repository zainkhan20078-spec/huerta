// Kiwi amarillo: smooth bronze skin with a pointed beak, golden flesh. Split along its
// length, where the green kiwi is sliced across.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, shrink, stroke, swell } from "../fruit-kit.mjs";

// stalk end up, the beak of the blossom end down
const BODY = [
  [0, -150], [58, -140], [96, -98], [112, -24], [104, 54], [74, 114], [32, 142], [16, 156], [0, 180, 1], [-16, 156],
  [-32, 142], [-74, 114], [-104, 54], [-112, -24], [-96, -98], [-58, -140],
];

const art = {
  ground: INK.indigo,
  draw(r) {
    return [
      whole(r, [650, 132], -64),
      half(r, "left", [548, 320], -20, 1.14),
      half(r, "right", [718, 372], 9, 1.14),
    ].join("");
  },
};

export default art;

function whole(r, at, rot) {
  const P = frame(at, rot, 1.05);
  const box = [at[0] - 200, at[1] - 160, at[0] + 200, at[1] + 160];
  return [
    mould("kiwi-gold", BODY, { at, rot, scale: 1.05, shade: INK.siena, lit: INK.canela, f: 0.91 }, [
      ink(dots(r, 300, box, [1.5, 2.6]), INK.cuero),
      ink(glint(r, at[0], at[1], 140, 96, { from: 186, to: 262, at: 0.74, count: 40, rot }), INK.arcilla),
    ].join("")),
    ink(disc(r, ...P.point(0, -148), 17, 10, { rot }), INK.nogal),
    ink(disc(r, ...P.point(0, 174), 8, 8), INK.nogal),
  ].join("");
}

function half(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const face = shrink(BODY, 0.9, 0.93);
  let rays = "";
  let pips = "";
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const inner = [Math.cos(a) * 24, -6 + Math.sin(a) * 80];
    const outer = [Math.cos(a) * 82, -6 + Math.sin(a) * 124];
    rays += brush(P([inner, outer]), [9, 1.5], 10);
  }
  // the pips stand in a long ring round the core
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + (r() - 0.5) * 0.08;
    const f = 1 + (i % 2) * 0.14;
    const [x, y] = P.point(Math.cos(a) * 40 * f, -6 + Math.sin(a) * 90 * f);
    pips += disc(r, x, y, 8.5, 5.5, { rot: (Math.atan2(Math.sin(a) * 40, Math.cos(a) * 90) * 180) / Math.PI + rot, count: 7 });
  }
  return [
    drop(BODY, at, rot, scale, INK.nogal, 12, 16),
    ink(P.d(BODY), INK.cuero),
    ink(P.d(face), INK.oro),
    inside(`gold-${id}`, P.d(face), ink(P.d(shrink(BODY, 0.7, 0.75)), INK.paja) + ink(rays, INK.paja)),
    ink(P.d([[0, -98, 1], [15, -52], [19, 6], [13, 62], [0, 102, 1], [-13, 62], [-19, 6], [-15, -52]]), INK.cream),
    ink(pips, INK.key),
    ink(swell(P([[0, -132], [0, -112], [0, -96]]), 6) + swell(P([[0, 100], [0, 130], [0, 158]]), 6), INK.cream),
    stroke(P([[0, -150], [2, -164]]), [20, 16], INK.nogal),
  ].join("");
}
