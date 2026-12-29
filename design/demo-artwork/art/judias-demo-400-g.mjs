// A glass jar of cooked white beans with a green lid; one bean drawn on the label.
import { INK } from "../lib/inks.mjs";
import { jar, label, shadow, shine, twoPlate } from "../lib/packs.mjs";
import { ink } from "../lib/print.mjs";
import { kidney } from "../lib/pulses.mjs";
import { brush, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.petroleo,
  draw(r) {
    const white = { skin: INK.paja, lit: INK.paper, scar: INK.canela };
    const beans = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 6; col++) {
        const x = 440 + col * 54 + (row % 2) * 26 + (r() - 0.5) * 16;
        const y = 150 + row * 52 + (r() - 0.5) * 16;
        if (x < 718 && y < 540) beans.push(kidney(r, `bean${row}-${col}`, [x, y], (r() - 0.5) * 100, 0.62, white));
      }
    }
    return [
      shadow(576, 568, 190),
      jar({ id: "beans", x: 402, y: 108, w: 348, h: 456, fill: INK.arcilla, fillShade: INK.cuero, lid: INK.hoja, lidShade: INK.verde }),
      beans.join(""),
      label("beans", 414, 272, 324, 170),
      twoPlate("mark", smooth(oval(628, 356, 88, 54, { count: 11, rot: -18, jitter: 0.01, r })), INK.canela, INK.paja, -14, -12),
      ink(brush([[588, 372], [624, 376], [662, 362]], [6, 13]), INK.cuero),
      shine(428, 142, 110, 22),
      shine(428, 462, 78, 22),
    ].join("");
  },
};

export default art;
