// A low jar of red pepper spread with a cloth cap tied round it; half a roasted pepper beside it.
import { INK } from "../lib/inks.mjs";
import { jar, label, shadow, shine } from "../lib/packs.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.bosque,
  draw(r) {
    const cloth = smooth([[440, 190], [468, 122], [590, 88], [712, 122], [742, 190], [706, 172], [668, 212], [628, 174], [590, 214], [552, 174], [512, 212], [474, 172]], { k: 1 / 7 });
    const pepper = smooth([[380, 236], [452, 208], [486, 262], [466, 338], [424, 392], [392, 358], [356, 308], [346, 258]]);
    return [
      shadow(590, 560, 190),
      jar({ id: "spread", x: 436, y: 222, w: 310, h: 334, fill: INK.teja, fillShade: INK.granate, lid: INK.cuero, lidShade: INK.siena }),
      ink(dots(r, 210, [450, 236, 730, 540], [4, 9]), INK.rojo),
      ink(dots(r, 90, [450, 236, 730, 540], [3, 6]), INK.nogal),
      label("spread", 448, 328, 286, 134),
      ink(smooth(oval(590, 394, 62, 44, { count: 9, jitter: 0.08, r })), INK.rojo),
      ink(brush([[590, 354], [600, 330], [622, 324]], [13, 7]), INK.hoja),
      ink(cloth, INK.rosa),
      inside("cloth", cloth, [478, 530, 582, 634, 686].map((x) => ink(`M${x} 70h24v160h-24z`, INK.carmin)).join("") + [126, 166].map((y) => ink(`M430 ${y}h330v18H430z`, INK.carmin, 'opacity="0.7"')).join("")),
      ink(brush([[458, 186], [590, 204], [726, 186]], [15, 15]), INK.paja),
      ink(pepper, INK.granate),
      inside("pepper", pepper, ink(smooth([[372, 244], [440, 224], [468, 270], [448, 332], [418, 366], [394, 340], [368, 300], [362, 264]]), INK.rojo) + ink(dots(r, 26, [380, 260, 450, 340], [3, 5]), INK.paja)),
      ink(brush([[418, 222], [430, 190], [458, 178]], [20, 10]), INK.hoja),
      shine(458, 250, 70, 18),
    ].join("");
  },
};

export default art;
