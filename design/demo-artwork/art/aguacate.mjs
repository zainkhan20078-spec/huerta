// Aguacate Hass: pear-shaped, nearly black and pebbled. Opened, one half keeps the great
// round stone and the other the hollow it left.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, shrink, stroke, swell } from "../lib/fruit.mjs";

const BODY = [
  [0, -178], [34, -168], [54, -136], [66, -94], [100, -52], [128, 8], [128, 72], [100, 124], [52, 154], [0, 164],
  [-52, 154], [-100, 124], [-128, 72], [-128, 8], [-100, -52], [-66, -94], [-54, -136], [-34, -168],
];

const art = {
  ground: INK.ladrillo,
  draw(r) {
    return [whole(r, [690, 160], 46), half(r, "stone", [552, 320], -22, 1.06, true), half(r, "hollow", [720, 390], 14, 1.02, false)].join("");
  },
};

export default art;

function whole(r, at, rot) {
  const P = frame(at, rot, 0.96);
  const box = [at[0] - 190, at[1] - 190, at[0] + 190, at[1] + 190];
  return [
    mould("avocado", BODY, { at, rot, scale: 0.96, shade: INK.key, lit: INK.umbria, f: 0.93 }, [
      // the pebbles of the skin, each catching the light on one side
      ink(dots(r, 330, box, [2.6, 4.8]), INK.key),
      ink(dots(r, 210, box, [1.8, 3.4], (x, y) => Math.max(0.1, 1 - Math.hypot(x - at[0] + 40, y - at[1] + 40) / 170)), INK.olivo),
      ink(dots(r, 90, box, [1.5, 2.6]), INK.ciruela),
      ink(glint(r, at[0], at[1], 118, 140, { from: 180, to: 252, at: 0.72, count: 40 }), INK.salvia),
    ].join("")),
    stroke(P([[0, -172], [4, -194], [16, -206]]), [20, 15], INK.cuero),
  ].join("");
}

function half(r, id, at, rot, scale, stone) {
  const P = frame(at, rot, scale);
  const flesh = P.d(shrink(BODY, 0.91, 0.93));
  const [sx, sy] = P.point(0, 56);
  const box = [at[0] - 160, at[1] - 200, at[0] + 160, at[1] + 180];
  return [
    drop(BODY, at, rot, scale, INK.granate, 12, 18),
    ink(P.d(BODY), INK.umbria),
    ink(flesh, INK.aceite),
    inside(`avocado-${id}`, flesh, ink(P.d(shrink(BODY, 0.83, 0.86)), INK.lima) + ink(P.d(shrink(BODY, 0.62, 0.68).map(([x, y]) => [x, y + 22])), INK.brote) + ink(dots(r, 40, box, [1.6, 2.6]), INK.oliva)),
    stone
      ? [
          ink(disc(r, sx + 3, sy + 4, 68 * scale, 70 * scale, { jitter: 0.012, count: 12 }), INK.nogal),
          ink(disc(r, sx - 3, sy - 3, 60 * scale, 62 * scale, { jitter: 0.012, count: 12 }), INK.siena),
          ink(disc(r, sx - 18, sy - 20, 30 * scale, 34 * scale, { jitter: 0.14, count: 11, rot: 30 }), INK.cuero),
          ink(glint(r, sx, sy, 62 * scale, 64 * scale, { from: 190, to: 256, at: 0.68, count: 18, size: 4.4 }), INK.arcilla),
        ].join("")
      : [
          // a hollow: its near wall is in shade, its far wall catches the light
          ink(smooth(oval(sx, sy, 66 * scale, 70 * scale, { count: 12, jitter: 0.012, r })), INK.oliva),
          ink(smooth(oval(sx + 8, sy + 10, 55 * scale, 57 * scale, { count: 12, jitter: 0.012, r })), INK.lima),
          ink(swell([[sx + 46, sy - 4], [sx + 38, sy + 38], [sx - 2, sy + 56]], 11), INK.brote),
        ].join(""),
    ink(disc(r, ...P.point(0, -168), 9 * scale, 7 * scale), INK.cuero),
  ].join("");
}
