// Orejón: dried apricot, leathery amber, lumpy with soft folds in every
// direction, a slit where the stone came out and a thin lit rim.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.bosque,
  draw(r) {
    const pieces = [[448, 122, -28, 0.96], [634, 92, 18, 1.0], [770, 212, 66, 0.94], [574, 258, -8, 1.3], [724, 388, 30, 1.14], [538, 448, -56, 1.02]];
    return pieces.map(([x, y, rot, s], i) => apricot(r, i, [x, y], rot, s)).join("");
  },
};

export default art;

function apricot(r, i, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const rim = oval(0, 0, 108, 84, { count: 13, jitter: 0.11, r });
  const body = smooth(P(rim));

  // folds: a groove with a lit lip below it, never two alike, none radiating
  let dark = "";
  let lit = "";
  for (let k = 0; k < 9; k++) {
    const a = r() * Math.PI * 2;
    const d = 34 + r() * 46;
    const [x, y] = [Math.cos(a) * d, Math.sin(a) * d * 0.76];
    const dir = a + Math.PI / 2 + (r() - 0.5) * 1.4;
    const len = 24 + r() * 30;
    const line = [[x - Math.cos(dir) * len * 0.5, y - Math.sin(dir) * len * 0.5], [x + (r() - 0.5) * 18, y + (r() - 0.5) * 18], [x + Math.cos(dir) * len * 0.5, y + Math.sin(dir) * len * 0.5]];
    dark += brush(P(line), (t) => 11 * Math.sin(Math.PI * t) + 1, 14);
    lit += brush(P(line.map(([px, py]) => [px + 6, py + 8])), (t) => 8 * Math.sin(Math.PI * t), 14);
  }
  const edge = spine(P(rim.slice(6, 11).map(([x, y]) => [x * 0.9, y * 0.9])), 30).map((p) => [p.x, p.y]);

  return [
    ink(smooth(P(rim.map(([x, y]) => [x + 11, y + 18]))), INK.key, 'opacity="0.45"'),
    ink(body, INK.ladrillo),
    inside(
      `dried${i}`,
      body,
      ink(smooth(P(rim.map(([x, y]) => [x * 0.92 - 7, y * 0.9 - 9]))), INK.teja) +
        ink(smooth(P(oval(-40, -26, 46, 30, { count: 9, jitter: 0.3, r }))) + smooth(P(oval(34, 24, 38, 26, { count: 9, jitter: 0.3, r }))), INK.naranja) +
        ink(dark, INK.ladrillo) +
        ink(lit, INK.oro) +
        ink(dots(r, 16, [at[0] - 90, at[1] - 70, at[0] + 90, at[1] + 70], [2, 3.6]), INK.paja),
    ),
    // the slit, pressed shut and crooked (an open one would look like an eye)
    ink(brush(P([[-38, -6], [-14, 6], [6, -2], [22, 10], [40, 6]]), (t) => 13 * Math.sin(Math.PI * t) + 2, 40), INK.vino),
    ink(brush(P([[-34, -18], [-12, -7], [8, -15], [24, -3], [38, -6]]), (t) => 8 * Math.sin(Math.PI * t), 40), INK.oro),
    ink(brush(edge, (t) => 9 * Math.sin(Math.PI * t), 30), INK.paja),
  ].join("");
}
