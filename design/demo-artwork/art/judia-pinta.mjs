// Judía pinta: cream beans freckled red, pouring out of a small cloth bag.
import { INK } from "../lib/inks.mjs";
import { weave } from "../lib/pantry.mjs";
import { ink, inside } from "../lib/print.mjs";
import { kidney } from "../lib/pulses.mjs";
import { brush, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.salvia,
  draw(r) {
    const pinta = { skin: INK.rosa, lit: INK.cream, scar: INK.canela, speckle: INK.carmin };
    // the bag lies tipped, its gathered mouth facing down and left
    const bag = smooth([[636, 206, 1], [606, 92], [672, 10], [800, -36, 1], [884, 40, 1], [868, 196], [792, 274], [706, 282, 1], [684, 236]]);
    const spill = [
      [622, 262, -34], [566, 306, 18], [664, 324, 56], [506, 348, -12], [598, 372, -48], [710, 378, 8], [452, 412, 40], [544, 424, 4], [644, 436, -28], [752, 448, 36], [498, 494, -40], [596, 500, 22], [696, 504, -6], [392, 196, 62],
    ];
    // the whole bag, brought down and in so it reads as a bag
    const move = (inner) => `<g transform="translate(-52 34)">${inner}</g>`;
    return [
      move([
      ink(smooth([[652, 222], [620, 106], [690, 22], [820, -26], [898, 56], [884, 214], [806, 294], [720, 302]]), INK.key, 'opacity="0.24"'),
      ink(bag, INK.cream),
      weave(r, "cloth", bag, [590, -40, 890, 290], INK.canela, 15),
      inside("folds", bag, ink([[[690, 214], [740, 130], [850, 70]], [[708, 250], [790, 200], [880, 170]], [[660, 168], [682, 90], [746, 30]]].map((l) => brush(l, (t) => 26 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08)), 24)).join(""), INK.paja)),
      // the mouth and its cord
      ink(smooth([[622, 206], [662, 196], [712, 232], [720, 280], [692, 296], [646, 266]]), INK.nogal),
      ].join("")),
      ...spill.map(([x, y, rot], i) => kidney(r, `pinta${i}`, [x - 30, y + 22], rot, 0.98, pinta)),
      move(ink(brush([[612, 196], [668, 208], [712, 250], [726, 296]], () => 15, 30), INK.rojo) + ink(brush([[700, 240], [748, 262], [740, 318], [712, 332]], [10, 7]) + brush([[694, 234], [730, 214], [776, 244], [782, 290]], [10, 7]), INK.rojo)),
    ].join("");
  },
};

export default art;
