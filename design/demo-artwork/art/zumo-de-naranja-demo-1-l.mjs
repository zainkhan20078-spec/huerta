// A carton with a gable top, and half an orange.
import { INK } from "../lib/inks.mjs";
import { shadow } from "../lib/packs.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, poly, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.cobalto,
  draw(r) {
    const front = poly([[430, 170], [630, 170], [630, 560], [430, 560]]);
    const side = poly([[630, 170], [726, 138], [726, 524], [630, 560]]);
    const gable = poly([[430, 170], [488, 76], [688, 56], [630, 170]]);
    const flank = poly([[630, 170], [688, 56], [726, 138]]);
    const seal = poly([[488, 76], [486, 38], [686, 18], [688, 56]]);
    const wheel = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      wheel.push(brush([[704 + Math.cos(a) * 16, 478 + Math.sin(a) * 16], [704 + Math.cos(a) * 62, 478 + Math.sin(a) * 62]], [7, 24]));
    }
    return [
      shadow(590, 562, 190),
      ink(front, INK.paper),
      ink(side, INK.lavanda),
      ink(gable, INK.cream),
      ink(flank, INK.lila),
      ink(seal, INK.paper),
      ink(brush([[488, 76], [688, 56]], [7, 7]), INK.lila),
      // the orange band, with one drawn fruit and no words
      ink("M430 250H630V440H430Z", INK.naranja),
      ink(poly([[630, 250], [726, 218], [726, 408], [630, 440]]), INK.teja),
      ink(smooth(oval(530, 348, 66, 64, { count: 10, jitter: 0.01, r })), INK.paper),
      ink(smooth(oval(530, 348, 52, 50, { count: 10, jitter: 0.01, r })), INK.teja),
      ink(brush([[530, 300], [556, 272], [596, 272]], [6, 30]), INK.hoja),
      ink(smooth(oval(704, 478, 90, 88, { count: 12, jitter: 0.008, r })), INK.teja),
      ink(smooth(oval(704, 478, 76, 74, { count: 12, jitter: 0.008, r })), INK.cream),
      inside("cut", smooth(oval(704, 478, 68, 66, { count: 12, jitter: 0.008, r })), wheel.map((d) => ink(d, INK.naranja)).join("")),
      ink(smooth(oval(704, 478, 12, 11, { count: 7, jitter: 0.1, r })), INK.cream),
    ].join("");
  },
};

export default art;
