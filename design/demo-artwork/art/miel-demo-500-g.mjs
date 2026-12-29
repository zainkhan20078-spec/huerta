// A round jar of honey with a wooden dipper over it. The honey is the only amber, inside the glass.
import { INK } from "../lib/inks.mjs";
import { box, label, shadow, shine, twoPlate } from "../lib/packs.mjs";
import { ink } from "../lib/print.mjs";
import { brush, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.olivo,
  draw(r) {
    const pot = smooth([[482, 196, 1], [650, 196, 1], [714, 270], [736, 390], [712, 500], [660, 562, 1], [478, 562, 1], [424, 500], [400, 390], [420, 270]], { k: 1 / 7 });
    const hexagon = (x, y, s) => `M${x - s} ${y}L${x - s / 2} ${y - s * 0.87}H${x + s / 2}L${x + s} ${y}L${x + s / 2} ${y + s * 0.87}H${x - s / 2}Z`;
    return [
      shadow(568, 564, 170),
      twoPlate("pot", pot, INK.teja, INK.oro, -34, -14),
      ink(box(470, 150, 196, 56, 14), INK.siena),
      ink(box(470, 150, 150, 56, 14), INK.cuero),
      label("honey", 440, 318, 256, 148),
      ...[[540, 376], [593, 406], [593, 346]].map(([x, y]) => ink(hexagon(x, y, 34), INK.teja) + ink(hexagon(x, y, 23), INK.oro)),
      shine(434, 280, 56, 20),
      shine(442, 478, 58, 20),
      // the dipper: a stick and its grooved head, with one drop
      ink(brush([[786, 22], [700, 82], [640, 116]], [20, 20]), INK.cuero),
      ...[0, 1, 2, 3].map((i) => ink(smooth(oval(640 - i * 24, 118 + i * 17, 16, 42, { count: 9, rot: 56, jitter: 0.01, r })), i % 2 ? INK.canela : INK.cuero)),
      ink(smooth([[560, 172, 1], [574, 200], [562, 214], [548, 200]]), INK.oro),
    ].join("");
  },
};

export default art;
