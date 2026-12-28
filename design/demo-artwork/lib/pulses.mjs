// Dry beans and the like: one function per shape of seed, so that which pulse it
// is can be read from the outline before the colour.
import { INK } from "./inks.mjs";
import { ink, inside } from "./print.mjs";
import { brush, dots, oval, place, smooth } from "./shapes.mjs";

// full along the back, barely hollow by the scar: pinched on both sides it would be a peanut
const KIDNEY = [[-62, -2], [-50, -27], [-22, -38], [10, -41], [40, -35], [59, -18], [62, 8], [46, 28], [20, 30], [0, 25], [-22, 30], [-50, 23]];

const shadow = (d) => ink(d, INK.key, 'opacity="0.34"');

/**
 * A kidney bean. `speckle` paints it freckled, as judía pinta is, with `freckles`
 * large and small spots; `edge` rims it, so that heaped beans stay separate.
 */
export function kidney(r, id, at, rot, scale, { skin, lit, scar, speckle = null, freckles = [60, 40], edge = null }) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(KIDNEY));
  const box = [at[0] - 66 * scale, at[1] - 60 * scale, at[0] + 66 * scale, at[1] + 60 * scale];
  return [
    shadow(smooth(P(KIDNEY.map(([x, y]) => [x + 8, y + 13])))),
    edge ? ink(smooth(P(KIDNEY.map(([x, y]) => [x * 1.13, y * 1.18]))), edge) : "",
    ink(body, skin),
    inside(
      id,
      body,
      ink(smooth(P(KIDNEY.map(([x, y]) => [x * 0.92 - 6, y * 0.86 - 8]))), lit) +
        (speckle ? ink(dots(r, freckles[0], box, [2.4 * scale, 6 * scale]), speckle) + ink(dots(r, freckles[1], box, [1.6, 3]), speckle) : ""),
    ),
    ink(brush(P([[-20, 18], [0, 14], [20, 19]]), (t) => 8 * scale * Math.sin(Math.PI * t), 16), scar),
  ].join("");
}

/** A small round bean, as the boliche is. */
export function boliche(r, id, at, scale, { skin, lit, scar }) {
  const [x, y] = at;
  const R = 36 * scale;
  const body = smooth(oval(x, y, R, R * 0.92, { count: 9, jitter: 0.03, r }));
  const rot = r() * 180 - 90;
  return [
    shadow(smooth(oval(x + 6, y + 10, R, R * 0.92, { count: 9, r }))),
    ink(body, skin),
    inside(id, body, ink(smooth(oval(x - R * 0.16, y - R * 0.18, R * 0.9, R * 0.82, { count: 9, r })), lit)),
    ink(brush(place([[-R * 0.36, R * 0.42], [0, R * 0.5], [R * 0.36, R * 0.42]], at, rot), (t) => 6 * scale * Math.sin(Math.PI * t), 12), scar),
  ].join("");
}

/** A chickpea: round, wrinkled, with its little beak. */
export function chickpea(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const outline = [[0, -58, 1], [16, -42], [40, -30], [50, -2], [44, 28], [20, 46], [-6, 50], [-34, 40], [-50, 14], [-48, -18], [-30, -38], [-12, -42]];
  const body = smooth(P(outline));
  return [
    shadow(smooth(P(outline.map(([x, y, c]) => [x + 8, y + 13, c])))),
    ink(body, INK.cuero),
    inside(
      id,
      body,
      ink(smooth(P(outline.map(([x, y, c]) => [x * 0.91 - 6, y * 0.91 - 7, c]))), INK.arcilla) +
        ink(smooth(P(oval(-16, -12, 22, 18, { count: 9, jitter: 0.14, r }))), INK.paja) +
        ink(brush(P([[2, -48], [-10, -20], [6, 6], [0, 30]]), (t) => 7 * Math.sin(Math.PI * t), 20) + brush(P([[14, -34], [30, -10], [26, 18]]), (t) => 6 * Math.sin(Math.PI * t), 16), INK.cuero),
    ),
  ].join("");
}

/**
 * A lentil: a thin flat disc with a sharp edge. The shading stays level across
 * the face, because anything rounded turns it into a pea or a peppercorn.
 */
export function lentil(r, id, at, rot, scale, [rim, face, edge], flat = 0.82) {
  const [x, y] = at;
  const R = 36 * scale;
  const disc = (dx, dy, f, g = f) => smooth(oval(x + dx, y + dy, R * f, R * flat * g, { count: 10, rot, jitter: 0.015, r }));
  const c = Math.cos((rot * Math.PI) / 180);
  const s = Math.sin((rot * Math.PI) / 180);
  const on = (u, v) => [x + u * R * c - v * R * flat * s, y + u * R * s + v * R * flat * c];
  return [
    shadow(disc(5, 8, 1)),
    ink(disc(0, 4, 1), rim),
    ink(disc(0, -2, 1, 0.94), face),
    // the keen edge catching the light
    ink(brush([on(-0.92, -0.12), on(-0.6, -0.7), on(0, -0.86), on(0.6, -0.68)], (t) => 6.5 * scale * Math.sin(Math.PI * t), 16), edge),
  ].join("");
}
