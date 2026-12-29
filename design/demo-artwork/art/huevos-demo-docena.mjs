// An open egg box seen from the front, and one egg out of it.
import { INK } from "../lib/inks.mjs";
import { shadow, twoPlate } from "../lib/packs.mjs";
import { ink } from "../lib/print.mjs";
import { glint, oval, poly, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.cielo,
  draw(r) {
    const egg = (id, x, y, rx, ry, rot = 0) => {
      const d = smooth(oval(x, y, rx, ry, { count: 11, rot, jitter: 0.006, r }));
      return twoPlate(id, d, INK.siena, INK.cuero, -12, -12) + ink(glint(r, x, y, rx, ry, { size: 3.4, count: 34 }), INK.paja);
    };
    const lid = poly([[386, 206], [438, 56], [760, 56], [792, 206]]);
    const tray = "M376 300H800L776 480Q772 506 744 506H430Q404 506 400 480Z";
    return [
      shadow(590, 512, 232),
      ink(lid, INK.cuero),
      ink(poly([[410, 196], [454, 78], [744, 78], [766, 196]]), INK.canela),
      ink("M384 206H792V232H384Z", INK.siena),
      ...[436, 508, 580, 652, 724].map((x, i) => egg(`back${i}`, x + 8, 272, 34, 46)),
      ...[424, 500, 576, 652, 728].map((x, i) => egg(`front${i}`, x + 6, 318, 40, 54)),
      twoPlate("tray", tray, INK.cuero, INK.canela, -26, 0),
      ...[462, 538, 614, 690].map((x) => ink(smooth([[x - 16, 308, 1], [x + 16, 308, 1], [x + 26, 402], [x, 420], [x - 26, 402]]), INK.cuero)),
      shadow(724, 560, 72),
      egg("loose", 722, 514, 66, 50, 16),
    ].join("");
  },
};

export default art;
