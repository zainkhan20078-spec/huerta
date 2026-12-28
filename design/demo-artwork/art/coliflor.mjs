// Coliflor: a white dome of tight curds sitting in a collar of grey-green leaves.
import { curd, wrapper } from "../lib/greens.mjs";
import { INK } from "../lib/inks.mjs";

const art = {
  ground: INK.cobalto,
  draw(r) {
    const curds = [[470, 200, 86], [556, 116, 92], [668, 118, 90], [746, 208, 84], [486, 286, 76], [612, 196, 112], [710, 296, 82], [578, 302, 88], [648, 342, 62]];
    const pale = { base: INK.cream, lit: INK.paper, shade: INK.paja };
    const green = { fill: INK.olivo, shade: INK.verde, rib: INK.cream };
    return [
      wrapper([[610, 420], [470, 310], [390, 190], [380, 34]], 112, green),
      wrapper([[650, 420], [770, 300], [818, 170], [812, 10]], 104, { ...green, phase: 2 }),
      wrapper([[620, 400], [590, 210], [600, 90], [560, -40]], 100, { ...green, fill: INK.verde, shade: INK.bosque, phase: 4 }),
      ...curds.map(([x, y, s], i) => curd(r, `curd${i}`, x, y, s, pale)),
      wrapper([[640, 560], [520, 450], [430, 376], [340, 318]], 100, { ...green, phase: 1 }),
      wrapper([[660, 560], [750, 440], [800, 330], [852, 230]], 108, { ...green, fill: INK.verde, shade: INK.bosque, phase: 3 }),
      wrapper([[650, 620], [610, 470], [578, 420], [520, 374]], 92, { ...green, phase: 5 }),
    ].join("");
  },
};

export default art;
