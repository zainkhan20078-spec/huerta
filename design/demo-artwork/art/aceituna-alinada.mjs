// Aceituna aliñada: olives of several ripenesses in a clay dish with garlic,
// lemon, thyme and flakes of red pepper. The dressing is what names it.
import { INK } from "../lib/inks.mjs";
import { clayDish } from "../lib/pantry.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.cobalto,
  draw(r) {
    const dish = clayDish(r, 596, 268, 236, 168);
    const green = [INK.aceite, INK.oliva, INK.lima];
    const turning = [INK.nogal, INK.cuero, INK.arcilla];
    const black = [INK.key, INK.ciruela, INK.violeta];
    const olives = [
      [470, 214, -30, green], [548, 180, 40, black], [636, 176, -12, green], [722, 198, 60, turning], [450, 278, 70, turning], [534, 254, 8, green],
      [690, 256, -44, black], [770, 262, 20, green], [494, 322, -58, black], [578, 318, 34, turning], [664, 336, -6, green], [748, 330, 52, black], [618, 240, 76, black],
    ];
    return [
      dish.back,
      ...olives.map(([x, y, rot, tones], i) => olive(i, [x, y], rot, tones)),
      lemon([716, 176], 96),
      garlic([600, 282], -24, 1.0),
      garlic([506, 296], 36, 0.9),
      thyme([[660, 300], [580, 220], [470, 170]]),
      thyme([[690, 310], [720, 240], [800, 210]]),
      ink(dots(r, 34, [440, 150, 780, 350], [3, 6]), INK.rojo),
      dish.front,
      olive(20, [446, 480], 62, green),
      olive(21, [760, 490], -40, black),
    ].join("");
  },
};

export default art;

function olive(i, at, rot, [dark, mid, lit]) {
  const P = (pts) => place(pts, at, rot);
  const shape = [[0, -52], [28, -40], [38, -8], [34, 26], [16, 48], [-10, 50], [-32, 32], [-38, -2], [-28, -36]];
  const body = smooth(P(shape));
  return [
    ink(smooth(P(shape.map(([x, y]) => [x + 7, y + 11]))), INK.key, 'opacity="0.38"'),
    ink(body, dark),
    inside(`mixed${i}`, body, ink(smooth(P(shape.map(([x, y]) => [x * 0.9 - 6, y * 0.9 - 7]))), mid) + ink(brush(P([[-20, 2], [-18, -22], [-4, -38]]), (t) => 11 * Math.sin(Math.PI * t), 16), lit)),
    ink(smooth(P([[-6, -46], [6, -46], [4, -38], [-4, -38]])), INK.canela),
  ].join("");
}

function lemon([x, y], R) {
  let segments = "";
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    const at = (da, f) => [x + Math.cos(a + da) * R * f, y + Math.sin(a + da) * R * f * 0.78];
    segments += smooth([[...at(0, 0.12), 1], at(-0.3, 0.5), at(-0.27, 0.74), at(0, 0.8), at(0.27, 0.74), at(0.3, 0.5)]);
  }
  const ring = (f) => smooth(oval(x, y, R * f, R * f * 0.78, { count: 12 }));
  return ink(smooth(oval(x + 8, y + 13, R, R * 0.78, { count: 12 })), INK.key, 'opacity="0.34"') + ink(ring(1), INK.limon) + ink(ring(0.88), INK.paper) + ink(segments, INK.paja);
}

function garlic(at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const clove = [[0, -62, 1], [16, -34], [34, -2], [32, 30], [12, 46], [-14, 46], [-32, 28], [-30, -4], [-14, -30]];
  const body = smooth(P(clove));
  return ink(smooth(P(clove.map(([x, y, c]) => [x + 7, y + 11, c]))), INK.key, 'opacity="0.34"') + ink(body, INK.cream) + inside(`clove${Math.round(at[0])}`, body, ink(smooth(P([[0, -56, 1], [-24, -10], [-22, 28], [-4, 40], [-4, 0]])), INK.paper) + ink(brush(P([[4, -44], [20, 0], [14, 36]]), (t) => 7 * Math.sin(Math.PI * t), 16), INK.lila)) + ink(smooth(P([[-18, 40], [0, 50], [18, 40], [10, 52], [-10, 52]])), INK.canela);
}

/** A thyme stem with its pairs of tiny leaves. */
function thyme(line) {
  let leaves = "";
  for (const p of spine(line, 14).slice(2)) {
    for (const side of [1, -1]) {
      const a = Math.atan2(p.ty, p.tx) + side * 1.0;
      leaves += brush([[p.x, p.y], [p.x + Math.cos(a) * 24, p.y + Math.sin(a) * 24]], (t) => 1 + 12 * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.12)), 8);
    }
  }
  return ink(brush(line, [8, 3]), INK.nogal) + ink(leaves, INK.olivo);
}
