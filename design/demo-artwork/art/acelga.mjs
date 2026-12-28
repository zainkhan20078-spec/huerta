// Acelga: broad crinkled leaves on fat white stalks (the pencas), which is what
// tells chard apart from spinach and lettuce at a glance.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, veins } from "../lib/shapes.mjs";

const art = {
  ground: INK.lavanda,
  draw(r) {
    return [
      chard(r, { id: "a", midrib: [[650, 650], [540, 470], [390, 300], [246, 112]], width: 132, start: 0.3, dark: INK.bosque, light: INK.verde, stalk: 62 }),
      chard(r, { id: "b", midrib: [[712, 650], [722, 440], [766, 250], [776, 30]], width: 128, start: 0.3, dark: INK.bosque, light: INK.verde, stalk: 60 }),
      chard(r, { id: "c", midrib: [[668, 660], [628, 430], [584, 232], [486, 8]], width: 168, start: 0.26, dark: INK.verde, light: INK.hoja, stalk: 88 }),
    ].join("");
  },
};

export default art;

function chard(r, { id, midrib, width, start, dark, light, stalk }) {
  const half = (t) => {
    const u = (t - start) / (1 - start);
    if (u <= 0) return 0;
    return width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.82))), 0.62);
  };
  const blade = leaf(midrib, half, { wave: 11, waves: 5.5, phase: id === "c" ? 1.2 : 0 });
  const stalkWidth = (t) => stalk * Math.pow(1 - t, 0.85) + 5;
  const box = [midrib[3][0] - width - 120, midrib[3][1] - 20, midrib[3][0] + width + 120, 470];

  return [
    ink(blade.d, light),
    ink(blade.halfD(1), dark),
    inside(
      `chard-${id}`,
      blade.d,
      // the puckered surface between the veins
      ink(dots(r, 90, box, [3, 8]), INK.umbria, 'opacity="0.32"') +
        ink(veins(blade, half, { from: start + 0.04, to: 0.9, count: 5, width: 18 * (stalk / 80), angle: 46, reach: 0.86, curve: 0.34 }), INK.brote),
    ),
    ink(brush(midrib, stalkWidth), INK.paper),
    // the ridge down the stalk
    ink(brush(midrib.map(([x, y]) => [x + stalk * 0.1, y + 8]), (t) => stalk * 0.14 * Math.max(0, 1 - t * 1.7), 32), INK.brote),
  ].join("");
}
