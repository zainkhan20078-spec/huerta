// Cebolleta: three spring onions standing in a tied bunch. Slim, smooth white bulbs that run up
// into hollow leaves part them from garlic (round and segmented) and from leeks (thick flat shafts).
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";
import { lifted, plated } from "../lib/veg.mjs";

// neck up: a slim teardrop, only gently swollen above the root plate
const BULB = [
  [-0.2, -1.42], [0.2, -1.42], [0.3, -0.96], [0.44, -0.48], [0.6, 0.02], [0.62, 0.46], [0.46, 0.8], [0.2, 0.99],
  [0, 1.03], [-0.2, 0.99], [-0.46, 0.8], [-0.62, 0.46], [-0.6, 0.02], [-0.44, -0.48], [-0.3, -0.96],
];

const art = {
  ground: INK.coral,
  draw(r) {
    // [bulb centre, radius, neck, leaves as [bend, tip]]
    const onions = [
      { at: [756, 426], R: 62, neck: [716, 290], leaves: [[[736, 150], [826, 14]], [[706, 140], [704, -40]], [[760, 190], [866, 132]]] },
      { at: [566, 448], R: 68, neck: [622, 306], leaves: [[[568, 170], [404, 82]], [[618, 150], [520, -30]], [[640, 160], [626, -40]]] },
      { at: [670, 486], R: 74, neck: [670, 326], leaves: [[[664, 180], [584, -40]], [[692, 176], [760, -30]], [[646, 210], [486, 176]]] },
    ];
    const bunch = [
      ...onions.map((o, i) => onion(r, i, o)),
      // the rubber band round the necks
      ink(brush([[596, 278], [646, 300], [700, 300], [746, 272]], [30, 30], 30), INK.cobalto),
      ink(brush([[598, 271], [646, 292], [698, 292], [742, 266]], [8, 8], 30), INK.cielo),
    ].join("");
    // lifted a little, so the roots clear the trim
    return `<g transform="translate(-16 -28)">${bunch}</g>`;
  },
};

export default art;

function onion(r, i, { at, R, neck, leaves }) {
  const lean = (Math.atan2(neck[1] - at[1], neck[0] - at[0]) * 180) / Math.PI + 90;
  const P = (pts) => place(pts.map(([x, y]) => [x * R, y * R]), at, lean);
  const [top] = P([[0, -1.2]]);
  const [low] = P([[0, -0.7]]);
  const bulb = smooth(P(BULB));
  const shaft = brush([low, top, neck], [R * 0.5, R * 0.54], 30);

  const tubes = leaves.map(([via, tip], k) => {
    const line = [[neck[0] + (k - 1) * 9, neck[1] + 8], via, tip];
    const width = (t) => (k === 2 ? 30 : 36) * (1 - Math.pow(t, 2.2) * 0.8);
    const tube = brush(line, width, 48);
    return (
      ink(tube, INK.bosque) +
      inside(`leaf-${i}-${k}`, tube, ink(brush(line.map(([x, y]) => [x - 7, y - 5]), (t) => width(t) * 0.66, 48), INK.verde) + ink(brush(line.map(([x, y]) => [x - 9, y - 7]), (t) => 8 * Math.sin(Math.PI * t) + 0.6, 40), INK.lima))
    );
  });

  let roots = "";
  for (let k = 0; k < 13; k++) {
    const u = (k / 12 - 0.5) * 2;
    const len = 0.45 + r() * 0.45;
    roots += brush(P([[u * 0.14, 0.98], [u * 0.36 + (r() - 0.5) * 0.14, 1.04 + len * 0.6], [u * 0.56 + (r() - 0.5) * 0.26, 1.06 + len]]), [6, 1.4], 10);
  }
  const box = [at[0] - R, at[1] - R, at[0] + R, at[1] + R];
  return [
    ...tubes,
    // white where it was under the soil, greening up into the leaves
    ink(shaft, INK.brote),
    ink(brush([low, [(top[0] * 2 + neck[0]) / 3, (top[1] * 2 + neck[1]) / 3]], [R * 0.46, R * 0.34], 16), INK.paper),
    ink(roots, INK.paper),
    ink(smooth(place(BULB.map(([x, y]) => [x * R, y * R]), [at[0] + 8, at[1] + 11], lean)), INK.arcilla),
    plated(
      `bulb-${i}`,
      bulb,
      INK.cream,
      ink(smooth(P(lifted(BULB, 0.82, 0.96, -0.13, -0.05))), INK.paper) +
        ink(dots(r, 8, box, [1.8, 3], (x, y) => Math.max(0, (x - at[0]) / R + (y - at[1]) / R - 0.2)), INK.arcilla),
    ),
    // the flat root plate
    ink(brush(P([[-0.18, 0.98], [0, 1.03], [0.18, 0.98]]), [R * 0.14, R * 0.14], 10), INK.canela),
  ].join("");
}
