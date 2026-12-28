// Judía de Embún, the boliche of the Hecho valley: a small round bean, kept here
// in a corked glass jar.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { boliche } from "../lib/pulses.mjs";
import { brush, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.granate,
  draw(r) {
    const white = { skin: INK.paja, lit: INK.cream, scar: INK.cuero };
    const jar = smooth([[512, 86, 1], [724, 86, 1], [728, 124], [790, 162], [802, 240], [802, 440], [786, 496], [720, 516], [516, 516], [450, 496], [434, 440], [434, 240], [446, 162], [508, 124]]);
    const packed = [];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 7; col++) {
        const x = 448 + col * 60 + (row % 2) * 30 + (r() - 0.5) * 12;
        const y = 218 + row * 48 + (r() - 0.5) * 12;
        packed.push([x, y]);
      }
    }
    const spilled = [[790, 500], [738, 544], [406, 528], [830, 440], [352, 470]];
    return [
      ink(smooth([[456, 180], [806, 180], [830, 460], [740, 540], [480, 540]]), INK.key, 'opacity="0.3"'),
      ink(jar, INK.cielo),
      inside("jar", jar, packed.map(([x, y], i) => boliche(r, `in${i}`, [x, y], 0.88, white)).join("") + ink(smooth([[760, 100], [820, 100], [820, 520], [756, 520]]), INK.turquesa, 'opacity="0.34"')),
      // flat reflections, one broad and one thin, as glass is printed
      ink(brush([[466, 210], [462, 330], [468, 440]], (t) => 20 * Math.sin(Math.PI * (0.1 + t * 0.8)), 30) + brush([[496, 226], [493, 300]], (t) => 7 * Math.sin(Math.PI * (0.1 + t * 0.8)), 20), INK.paper, 'opacity="0.85"'),
      // neck, cork and string
      ink(smooth([[500, 78, 1], [736, 78, 1], [730, 118, 1], [506, 118, 1]]), INK.cielo),
      ink(brush([[500, 80], [618, 86], [736, 80]], () => 16, 30) + brush([[506, 116], [618, 124], [730, 116]], () => 12, 30), INK.paper),
      ink(smooth([[526, -6, 1], [712, -6, 1], [700, 72, 1], [538, 72, 1]]), INK.cuero),
      ink(brush([[534, 16], [620, 22], [704, 16]], () => 8, 20) + brush([[540, 46], [620, 52], [698, 46]], () => 6, 20), INK.canela),
      ink(brush([[506, 100], [618, 106], [730, 100]], () => 9, 30) + brush([[700, 104], [742, 136], [732, 182]], [7, 5]) + brush([[704, 104], [762, 124], [774, 164]], [7, 5]), INK.canela),
      ...spilled.map(([x, y], i) => boliche(r, `out${i}`, [x, y], 1.0, white)),
    ].join("");
  },
};

export default art;
