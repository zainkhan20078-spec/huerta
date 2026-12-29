// An open tin with its lid up, and a wedge of tomato.
import { INK } from "../lib/inks.mjs";
import { label, shadow, shine, twoPlate } from "../lib/packs.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.verde,
  draw(r) {
    const tin = "M426 196H712V540Q712 572 569 572Q426 572 426 540Z";
    const wedge = smooth([[640, 516, 1], [790, 470, 1], [782, 530], [742, 566], [690, 562]]);
    const lid = smooth(oval(678, 110, 112, 74, { count: 12, rot: -24, jitter: 0.006, r }));
    return [
      shadow(580, 570, 176),
      twoPlate("lid", lid, INK.lila, INK.paper, -18, -10),
      ink(smooth(oval(678, 110, 70, 44, { count: 10, rot: -24, jitter: 0.01, r })), INK.lila, 'opacity="0.8"'),
      twoPlate("tin", tin, INK.lila, INK.lavanda, -40, 0),
      ink(smooth(oval(569, 196, 143, 44, { count: 14, jitter: 0, r })), INK.lila),
      ink(smooth(oval(569, 198, 128, 34, { count: 14, jitter: 0, r })), INK.granate),
      ink(smooth(oval(558, 204, 108, 25, { count: 11, jitter: 0.08, r })), INK.rojo),
      label("tin", 426, 268, 286, 224),
      ink("M426 268H712V300H426Z", INK.rojo),
      ink("M426 460H712V492H426Z", INK.rojo),
      ink(smooth(oval(582, 382, 68, 60, { count: 10, jitter: 0.02, r })), INK.rojo),
      ink(brush([[582, 330], [586, 310], [604, 300]], [12, 6]), INK.verde),
      ...[-1.9, -0.6, 0.6, 1.9].map((a) => ink(brush([[584, 334], [584 + Math.sin(a) * 34, 334 + Math.cos(a) * 16]], [13, 2]), INK.hoja)),
      shine(446, 510, 44, 14),
      ink(wedge, INK.granate),
      inside("wedge", wedge, ink(smooth([[652, 522], [778, 486], [766, 524], [734, 550], [694, 548]]), INK.coral) + [[698, 530], [724, 522], [750, 510], [716, 540]].map(([x, y]) => ink(smooth(oval(x, y, 7, 5, { count: 7 })), INK.paja)).join("")),
    ].join("");
  },
};

export default art;
