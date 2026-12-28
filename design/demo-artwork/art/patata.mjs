// Patata: the everyday potato, big, tan and plain, with one halved beside them to show the
// pale flesh. (Patata agria has its chips and patata roja its basket.)
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";

// a fat oval, fuller at one end, never waisted
const SPUD = [[-160, -2], [-142, -62], [-92, -96], [-18, -102], [58, -100], [124, -78], [162, -22], [156, 44], [112, 88], [36, 108], [-52, 100], [-130, 66]];

const art = {
  ground: INK.indigo,
  draw(r) {
    return [
      potato(r, "c", [742, 124], 40, 0.84, [[-50, -20], [40, 30]]),
      potato(r, "b", [488, 132], -30, 0.7, [[-40, -30], [50, 14]]),
      potato(r, "a", [616, 234], -15, 1.16, [[-92, -34], [-10, 38], [62, -50], [100, 18]]),
      half(r, [672, 464], -14, 1),
    ].join("");
  },
};

export default art;

/** An eye: a short shallow crease with one small bud in it. */
function eye(r, P, x, y) {
  const crease = brush(P([[x - 17, y - 3], [x, y + 5], [x + 17, y - 4]]), (t) => 7 * Math.sin(Math.PI * t) + 0.8, 14);
  return ink(crease, INK.siena) + ink(smooth(oval(...P([[x + 1, y - 2]])[0], 4.4, 3.6, { count: 6, r })), INK.nogal);
}

function potato(r, id, at, rot, scale, eyes) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(SPUD));
  const reach = 170 * scale;
  const box = [at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach];
  return [
    ink(smooth(P(SPUD.map(([x, y]) => [x + 10, y + 18]))), INK.key, 'opacity="0.42"'),
    ink(body, INK.cuero),
    inside(
      `spud-${id}`,
      body,
      ink(smooth(P(SPUD.map(([x, y]) => [x * 0.93 - 11, y * 0.9 - 13]))), INK.canela) +
        ink(smooth(P(oval(-60, -44, 70, 34, { count: 11, jitter: 0.2, r }))), INK.arcilla) +
        ink(dots(r, 120, box, [1.6, 3.2]), INK.cuero) +
        ink(dots(r, 30, box, [2.4, 4.4], (x, y) => Math.max(0, (x - at[0]) / reach + (y - at[1]) / reach)), INK.siena, 'opacity="0.7"'),
    ),
    eyes.map(([x, y]) => eye(r, P, x, y)).join(""),
  ].join("");
}

/** Halved and lying face up: thin skin, pale flesh and the faint ring inside it. */
function half(r, [cx, cy], rot, scale) {
  const face = (f, dx = 0, dy = 0, jitter = 0.02) => smooth(oval(cx + dx, cy + dy, 134 * f * scale, 100 * f * scale, { count: 14, rot, jitter, r }));
  const flesh = face(0.91);
  return [
    ink(face(1, 14, 30), INK.key, 'opacity="0.42"'),
    ink(face(1, 3, 12), INK.siena),
    ink(face(1), INK.cuero),
    ink(flesh, INK.cream),
    inside(
      "spud-cut",
      flesh,
      // the vascular ring: thin, broken and off centre, nothing like a yolk
      ink([[-84, -18, -58, -56, -6, -62], [26, -62, 66, -48, 86, -14], [88, 14, 62, 48, 18, 56], [-22, 56, -62, 40, -82, 12]].map(([ax, ay, bx, by, ex, ey]) => brush([[cx + ax, cy + ay], [cx + bx, cy + by], [cx + ex, cy + ey]], (t) => 8 * Math.sin(Math.PI * t) + 1, 18)).join(""), INK.arcilla, 'opacity="0.75"') +
        ink(dots(r, 60, [cx - 110, cy - 80, cx + 110, cy + 80], [1.8, 3.4]), INK.arcilla, 'opacity="0.6"'),
    ),
  ].join("");
}
