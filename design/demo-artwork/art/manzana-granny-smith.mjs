// Manzana Granny Smith: one even, sharp green with pale freckles, caught half peeled.
// The long curl of peel is its shape in the grid; no other apple here has it.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, smooth } from "../lib/shapes.mjs";
import { frame, shrink, stroke } from "../lib/fruit.mjs";

const BODY = [
  [0, -152], [58, -186], [136, -168], [184, -108], [198, -18], [182, 72], [138, 146], [90, 188], [42, 196], [8, 178],
  [-28, 198], [-82, 192], [-132, 148], [-180, 66], [-196, -24], [-182, -112], [-130, -170], [-58, -188],
];

const art = {
  ground: INK.ladrillo,
  draw(r) {
    const at = [520, 208];
    const P = frame(at, -4);
    const body = P.d(BODY);
    const lit = smooth(frame([at[0] - 16, at[1] - 14], -4)(shrink(BODY, 0.92)));

    return [
      foliage([[532, 34], [598, -8], [692, -6], [770, 52]], pointed(56, 0.8), { side: 1, width: 5, teeth: 1.6, toothCount: 22 }),
      ink(body, INK.verde),
      inside(
        "granny",
        body,
        // lima printed under a thin pull of leaf green makes the cool apple green
        ink(lit, INK.lima) +
          ink(lit, INK.hoja, 'opacity="0.46"') +
          ink(dots(r, 130, [310, 20, 730, 420], [2.2, 4.4]), INK.brote) +
          ink(glint(r, at[0], at[1], 196, 188, { from: 186, to: 266, at: 0.74, count: 78, size: 5 }), INK.paper) +
          // where the knife has been: pale flesh, a greener rim left by the skin
          ink(smooth([[760, 120], [690, 208], [636, 250], [574, 288], [522, 344], [488, 430], [760, 460]]), INK.brote) +
          ink(smooth([[764, 140], [704, 218], [650, 262], [592, 300], [542, 354], [512, 440], [764, 460]]), INK.cream) +
          ink(brush([[700, 260], [650, 318], [590, 372]], [30, 6]), INK.paja),
      ),
      ink(P.d([[-52, -184], [-18, -154], [24, -154], [60, -186], [18, -170], [-16, -172]]), INK.verde),
      stroke(P([[2, -158], [0, -194], [12, -222]]), [15, 10], INK.nogal),
      peel(),
    ].join("");
  },
};

export default art;

/**
 * The peel coming away in a corkscrew, seen a little from above: the near half of
 * each turn shows green skin with a sliver of flesh under it, the far half shows
 * the pale inside with a sliver of skin over it.
 */
function peel() {
  const [cx, top, across, dip, rise] = [690, 292, 76, 56, 100];
  const half = (turn, near) =>
    Array.from({ length: 11 }, (_, i) => {
      const u = i / 10;
      const a = (near ? 0 : Math.PI) + u * Math.PI;
      return [cx + turn * 10 + Math.cos(a) * across, top + (turn + (near ? u : 1 + u) / 2) * rise + Math.sin(a) * dip];
    });
  // a ribbon is widest where it faces us and thins where it turns away
  const size = (turn, near) => {
    const at = turn * 2 + (near ? 0 : 1);
    return (t) => (56 - (at + t) * 4.2) * (0.58 + 0.42 * Math.sin(Math.PI * t));
  };
  const edge = (line, width, side) => brush(line.map(([x, y], i) => [x, y + side * width(i / 10) * 0.34]), (t) => width(t) * 0.3);
  const turns = [0, 1, 2];
  const back = turns.slice(0, 2).map((t) => {
    const line = half(t, false);
    const w = size(t, false);
    // the same green runs round both edges, so each turn reads as one strip
    const strip = brush(line, w);
    return ink(strip, INK.lima) + ink(strip, INK.hoja, 'opacity="0.46"') + ink(brush(line, (u) => w(u) * 0.54), INK.paja);
  });
  const front = turns.map((t) => {
    const line = half(t, true);
    const w = size(t, true);
    const green = brush(line, w);
    return ink(green, INK.lima) + ink(green, INK.hoja, 'opacity="0.46"') + ink(edge(line, w, 1), INK.cream);
  });
  // the end still joined to the fruit
  const lead = [[584, 268], [644, 296], [714, 308], [766, 292]];
  const joined = brush(lead, (t) => 44 + 8 * Math.sin(Math.PI * t) - 16 * t);
  return [...back, ink(joined, INK.lima), ink(joined, INK.hoja, 'opacity="0.46"'), ink(brush(lead.map(([x, y]) => [x, y + 15]), (t) => 13 - 4 * t), INK.cream), ...front].join("");
}
