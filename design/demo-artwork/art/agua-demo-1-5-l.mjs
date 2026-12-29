// A clear bottle of water with a blue cap and one drop on its label, and a full glass.
import { INK } from "../lib/inks.mjs";
import { bottle, label, shadow, shine, twoPlate, box } from "../lib/packs.mjs";
import { ink, inside } from "../lib/print.mjs";
import { smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.siena,
  draw() {
    const glass = "M664 296L792 296L772 548Q770 566 752 566L704 566Q686 566 684 548Z";
    const drop = smooth([[534, 276, 1], [568, 330], [572, 358], [556, 382], [534, 390], [512, 382], [496, 358], [500, 330]], { k: 1 / 6 });
    return [
      shadow(532, 564, 148),
      bottle({ id: "water", x: 428, top: 22, w: 208, bottom: 562, glass: INK.paper, fill: INK.cielo, fillShade: INK.turquesa, cap: INK.cobalto, capShade: INK.indigo }),
      // the ribs that stiffen a water bottle
      ...[456, 486, 516].map((y) => ink(box(428, y, 208, 11, 5), INK.turquesa, 'opacity="0.55"')),
      label("water", 428, 252, 208, 160),
      twoPlate("drop", drop, INK.indigo, INK.cobalto, -12, -8),
      shine(450, 196, 56),
      shine(450, 428, 116),
      shadow(728, 566, 74),
      ink(glass, INK.lavanda),
      inside("tumbler", glass, ink("M656 356H800V580H656Z", INK.cielo) + ink("M734 356H800V580H734Z", INK.turquesa)),
      twoPlate("rim", box(660, 288, 136, 20, 9), INK.lila, INK.paper, -20, -6),
      shine(688, 372, 160, 14),
    ].join("");
  },
};

export default art;
