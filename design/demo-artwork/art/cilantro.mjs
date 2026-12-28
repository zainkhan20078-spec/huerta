// Cilantro, sold with its roots on: thin stems, small rounded fans of leaf, white
// flower heads and the round seeds that give it away.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, oval, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.lavanda,
  draw(r) {
    const root = [664, 512];
    const stems = [
      [[560, 380], [430, 312]], [[590, 340], [468, 188]], [[640, 300], [566, 110]], [[678, 300], [684, 82]], [[712, 330], [776, 178]],
      [[700, 392], [802, 318]], [[612, 420], [500, 388]],
    ];
    const out = stems.map(([mid, end]) => ink(brush([root, mid, end], [13, 5]), INK.olivo));
    for (const [i, [mid, end]] of stems.entries()) {
      const turn = (Math.atan2(end[1] - mid[1], end[0] - mid[0]) * 180) / Math.PI + 90;
      out.push(fan(r, end, turn, 1.22, i % 2), fan(r, [(mid[0] + end[0]) / 2 - 40, (mid[1] + end[1]) / 2 + 4], turn - 62, 0.82, (i + 1) % 2), fan(r, [(mid[0] + end[0]) / 2 + 40, (mid[1] + end[1]) / 2 - 6], turn + 58, 0.76, i % 2));
    }
    out.push(umbel(r, [520, 88], 1), umbel(r, [792, 74], 0.82), seeds(r, [[760, 440], [792, 470], [752, 488], [800, 506], [770, 526]]));
    // roots and the tie
    let roots = "";
    for (let i = 0; i < 16; i++) {
      const u = i / 15 - 0.5;
      roots += brush([[root[0] + u * 26, root[1]], [root[0] + u * 90 + (r() - 0.5) * 20, root[1] + 46], [root[0] + u * 140 + (r() - 0.5) * 36, root[1] + 70 + r() * 40]], [7, 1], 10);
    }
    out.push(ink(roots, INK.canela), ink(brush([[632, 470], [668, 480], [704, 466]], () => 26), INK.coral));
    return out.join("");
  },
};

export default art;

/** A rounded three-part leaflet with scalloped edges, unlike parsley's points. */
function fan(r, at, turn, scale, tone) {
  const P = (pts) => place(pts, at, turn + (r() - 0.5) * 20, scale);
  const lobe = (angle, len, w) => {
    const Q = (pts) => place(pts, [0, 0], angle);
    return smooth(P(Q([[0, 6], [w * 0.4, -len * 0.3], [w, -len * 0.62], [w * 0.92, -len * 0.82], [w * 0.55, -len * 0.84], [w * 0.5, -len * 1.04], [w * 0.1, -len * 0.98], [-w * 0.14, -len * 1.08], [-w * 0.5, -len * 0.98], [-w * 0.56, -len * 0.82], [-w * 0.94, -len * 0.8], [-w, -len * 0.6], [-w * 0.4, -len * 0.3]])));
  };
  return [
    ink(lobe(-58, 52, 25) + lobe(58, 52, 25), tone ? INK.verde : INK.hoja),
    ink(lobe(0, 66, 30), tone ? INK.hoja : INK.verde),
    ink([-58, 0, 58].map((a) => brush(P(place([[0, 4], [0, -22], [0, -40]], [0, 0], a)), [5, 1], 8)).join(""), INK.brote),
  ].join("");
}

/** A flat head of tiny white flowers. */
function umbel(r, [x, y], scale) {
  let rays = "";
  let flowers = "";
  let eyes = "";
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI * 0.5 + (i - 3) * 0.4;
    const end = [x + Math.cos(a) * 62 * scale, y + 46 * scale + Math.sin(a) * 66 * scale];
    rays += brush([[x, y + 56 * scale], end], [4.5, 2.5], 4);
    for (let k = 0; k < 5; k++) {
      const b = (k / 5) * Math.PI * 2 + i;
      flowers += smooth(oval(end[0] + Math.cos(b) * 9 * scale, end[1] + Math.sin(b) * 8 * scale, 8 * scale, 7 * scale, { count: 6, r }));
    }
    eyes += smooth(oval(end[0], end[1], 4.5 * scale, 4.5 * scale, { count: 6, r }));
  }
  return ink(brush([[x + 40 * scale, y + 150 * scale], [x + 4, y + 56 * scale]], [7, 5]) + rays, INK.olivo) + ink(flowers, INK.paper) + ink(eyes, INK.lila);
}

function seeds(r, spots) {
  return spots
    .map(([x, y]) => ink(smooth(oval(x + 4, y + 7, 16, 16, { count: 9, r })), INK.key, 'opacity="0.25"') + ink(smooth(oval(x, y, 16, 16, { count: 9, r })), INK.canela) + ink(brush([[x - 8, y - 10], [x - 3, y], [x - 8, y + 10]], [3, 1], 8) + brush([[x + 4, y - 13], [x + 8, y], [x + 3, y + 12]], [3, 1], 8), INK.cuero))
    .join("");
}
