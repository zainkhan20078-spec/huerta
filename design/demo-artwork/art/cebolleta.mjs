// Cebolleta: three spring onions standing in a tied bunch. The big round white bulbs and the thin
// hollow leaves are what part them from leeks, which are straight thick shafts with flat leaves.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";
import { lifted, plated } from "../lib/veg.mjs";

// neck up: round as a ball, drawn to a short point at the root plate
const BULB = [
  [-0.3, -1.06], [0.3, -1.06], [0.52, -0.7], [0.92, -0.36], [1.02, 0.16], [0.8, 0.66], [0.3, 0.94], [0, 1.02], [-0.3, 0.94],
  [-0.8, 0.66], [-1.02, 0.16], [-0.92, -0.36], [-0.52, -0.7],
];

const art = {
  ground: INK.coral,
  draw(r) {
    // [bulb centre, radius, neck, leaves as [bend, tip]]
    const onions = [
      { at: [756, 420], R: 62, neck: [716, 296], leaves: [[[736, 150], [826, 14]], [[706, 140], [704, -40]], [[760, 190], [866, 132]]] },
      { at: [566, 444], R: 70, neck: [622, 310], leaves: [[[568, 170], [404, 82]], [[618, 150], [520, -30]], [[640, 160], [626, -40]]] },
      { at: [672, 490], R: 78, neck: [670, 330], leaves: [[[664, 180], [584, -40]], [[692, 176], [760, -30]], [[646, 210], [486, 176]]] },
    ];
    const bunch = [
      ...onions.map((o, i) => onion(r, i, o)),
      // the rubber band round the necks
      ink(brush([[590, 282], [646, 306], [700, 306], [750, 276]], [32, 32], 30), INK.cobalto),
      ink(brush([[592, 275], [646, 298], [698, 298], [746, 270]], [8, 8], 30), INK.cielo),
    ].join("");
    // lifted a little, so the roots clear the trim
    return `<g transform="translate(-16 -28)">${bunch}</g>`;
  },
};

export default art;

function onion(r, i, { at, R, neck, leaves }) {
  const lean = (Math.atan2(neck[1] - at[1], neck[0] - at[0]) * 180) / Math.PI + 90;
  const P = (pts) => place(pts.map(([x, y]) => [x * R, y * R]), at, lean);
  const [top] = P([[0, -0.9]]);
  const bulb = smooth(P(BULB));
  const shaft = brush([top, [(top[0] + neck[0]) / 2, (top[1] + neck[1]) / 2], neck], [R * 0.82, R * 0.6], 24);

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
  for (let k = 0; k < 15; k++) {
    const u = (k / 14 - 0.5) * 2;
    const len = 0.5 + r() * 0.5;
    roots += brush(P([[u * 0.2, 0.96], [u * 0.5 + (r() - 0.5) * 0.16, 1.02 + len * 0.6], [u * 0.78 + (r() - 0.5) * 0.3, 1.04 + len]]), [6.5, 1.4], 10);
  }
  const box = [at[0] - R, at[1] - R, at[0] + R, at[1] + R];
  return [
    ...tubes,
    ink(shaft, INK.brote),
    ink(brush([neck, [(top[0] + neck[0]) / 2 - 8, (top[1] + neck[1]) / 2], [top[0] - 10, top[1]]], [9, 14], 20), INK.paper),
    ink(roots, INK.paper),
    ink(smooth(place(BULB.map(([x, y]) => [x * R, y * R]), [at[0] + 8, at[1] + 11], lean)), INK.arcilla),
    plated(
      `bulb-${i}`,
      bulb,
      INK.cream,
      ink(smooth(P(lifted(BULB, 0.9, 0.92, -0.1, -0.08))), INK.paper) +
        // the fine veins of the skin, rising to the neck
        ink([-0.52, 0, 0.52].map((u) => brush(P([[u * 0.2, -0.98], [u, -0.2], [u * 0.9, 0.5], [u * 0.2, 0.96]]), (t) => 5.5 * Math.sin(Math.PI * t) + 0.6, 24)).join(""), INK.salvia) +
        ink(dots(r, 14, box, [1.8, 3], (x, y) => Math.max(0, (x - at[0]) / R + (y - at[1]) / R - 0.2)), INK.arcilla),
    ),
    // the flat root plate
    ink(brush(P([[-0.2, 0.96], [0, 1.02], [0.2, 0.96]]), [R * 0.17, R * 0.17], 10), INK.canela),
  ].join("");
}
