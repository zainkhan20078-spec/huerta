// A large bottle of cola with a glass beside it: straight sides, a lilac label with three bubbles. No brand, no red.
import { INK } from "../lib/inks.mjs";
import { bottle, box, label, shadow, shine, twoPlate } from "../lib/packs.mjs";
import { ink, inside } from "../lib/print.mjs";
import { dots, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.rosa,
  draw(r) {
    const glass = "M668 302L792 302L772 550Q770 566 754 566L706 566Q690 566 688 550Z";
    return [
      shadow(530, 564, 150),
      bottle({ id: "cola", x: 424, top: 24, w: 214, bottom: 562, glass: INK.nogal, fill: INK.siena, fillShade: INK.key, cap: INK.violeta, capShade: INK.ciruela }),
      label("cola", 424, 262, 214, 150),
      ...[[500, 350, 30], [556, 316, 20], [568, 372, 13]].map(([x, y, s]) => ink(smooth(oval(x, y, s, s, { count: 9, jitter: 0.03, r })), INK.violeta)),
      shine(446, 196, 60),
      shine(446, 430, 110),
      shadow(732, 566, 74),
      ink(glass, INK.lavanda),
      inside("tumbler", glass, ink("M660 372H800V580H660Z", INK.siena) + ink("M736 372H800V580H736Z", INK.nogal) + ink(dots(r, 46, [670, 384, 776, 540], [3, 6]), INK.canela) + ink(box(670, 358, 118, 30, 14), INK.arcilla)),
      twoPlate("rim", box(664, 294, 132, 20, 9), INK.lila, INK.paper, -20, -6),
      shine(690, 392, 140, 12),
    ].join("");
  },
};

export default art;
