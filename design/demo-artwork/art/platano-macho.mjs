// Plátano macho, the cooking plantain: a hand of three, far thicker than any banana,
// flat-sided, turning from green to yellow with big black patches, still joined at
// the cut stalk. One thick slice shows the salmon flesh.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { dots, oval, poly, smooth, spine } from "../lib/shapes.mjs";
import { disc, stroke, swell } from "../lib/fruit.mjs";

const art = {
  ground: INK.lavanda,
  draw(r) {
    // each finger runs from its neck at the stalk, lower right, to its tip
    const hand = [
      finger(r, "c", [[786, 438], [800, 286], [744, 122], [612, 6]], 128),
      finger(r, "b", [[766, 456], [704, 302], [576, 164], [398, 90]], 138),
      finger(r, "a", [[750, 482], [616, 388], [458, 278], [292, 232]], 144),
      crown(r),
    ].join("");
    return `<g transform="translate(-52 -14)">${hand}</g>` + slice(r, 566, 508, 68, -14);
  },
};

export default art;

function finger(r, id, points, width) {
  // a narrow neck, thick nearly to the end, then a blunt point
  const half = (t) => (width / 2) * Math.min(1, 0.4 + t * 2.8) * Math.min(1, 0.24 + (1 - t) * 3.4);
  const line = spine(points, 64);
  const at = (f) => line.map((p) => [p.x - p.ty * half(p.t) * f, p.y + p.tx * half(p.t) * f]);
  const body = poly([...at(1), ...at(-1).reverse()]);
  const band = (a, b) => poly([...at(a), ...at(b).reverse()]);
  const ridge = (f, w) => swell(at(f).filter((_, i) => i % 8 === 0 && i > 0 && i < 64), w);
  const xs = line.map((p) => p.x);
  const ys = line.map((p) => p.y);
  const box = [Math.min(...xs) - 60, Math.min(...ys) - 60, Math.max(...xs) + 60, Math.max(...ys) + 60];
  const along = (t) => line[Math.round(t * 64)];
  const patch = (t, f, long, wide, jitter) => {
    const p = along(t);
    const rot = (Math.atan2(p.ty, p.tx) * 180) / Math.PI;
    return smooth(oval(p.x - p.ty * half(t) * f, p.y + p.tx * half(t) * f, long, wide, { count: 13, rot, jitter, r }));
  };

  let black = "";
  for (const [t, f] of [[0.2, -0.5], [0.42, 0.5], [0.62, -0.2], [0.8, 0.3]]) {
    black += patch(t, f + (r() - 0.5) * 0.3, 24 + r() * 26, 13 + r() * 12, 0.5);
  }
  const tip = along(1);
  return [
    ink(body, INK.aceite),
    inside(
      `macho-${id}`,
      body,
      // three flat faces with a hard ridge between each
      ink(band(-0.34, 1), INK.oliva) +
        ink(band(0.28, 1), INK.pera) +
        ink(patch(0.34, -0.66, 62, 20, 0.4) + patch(0.68, 0.66, 52, 18, 0.4), INK.oro) +
        ink(ridge(-0.34, 11), INK.umbria) +
        ink(ridge(0.28, 8), INK.aceite) +
        ink(black, INK.nogal) +
        ink(patch(0.42, 0.5, 14, 7, 0.4) + patch(0.62, -0.2, 16, 8, 0.4), INK.key) +
        ink(dots(r, 90, box, [1.8, 3.8]), INK.nogal),
    ),
    stroke([[tip.x - tip.tx * 14, tip.y - tip.ty * 14], [tip.x + tip.tx * 8, tip.y + tip.ty * 8], [tip.x + tip.tx * 30, tip.y + tip.ty * 30]], [width * 0.26, 13], INK.nogal),
  ].join("");
}

/** The stub of the bunch stalk, cut across, where the three necks meet. */
function crown(r) {
  const knob = [[716, 476], [748, 434], [800, 420], [840, 446], [846, 500], [806, 544], [756, 546], [724, 520]];
  return [
    ink(smooth(knob), INK.aceite),
    ink(smooth(knob.map(([x, y]) => [x * 0.93 + 46, y * 0.93 + 28])), INK.oliva),
    stroke([[730, 470], [770, 486], [800, 478]], [18, 8], INK.umbria),
    ink(smooth(oval(800, 516, 40, 30, { count: 11, rot: -30, jitter: 0.1, r })), INK.nogal),
    ink(smooth(oval(798, 513, 30, 21, { count: 11, rot: -30, jitter: 0.12, r })), INK.paja),
    ink([[786, 508], [802, 504], [812, 518], [794, 522]].map(([x, y]) => disc(r, x, y, 4)).join(""), INK.cuero),
  ].join("");
}

/** A thick round off a fourth: heavy skin, salmon flesh, the faint three-part heart. */
function slice(r, cx, cy, R, rot) {
  const corners = (f, dx = 0, dy = 0) =>
    smooth(
      Array.from({ length: 10 }, (_, i) => {
        const a = ((rot + i * 36) * Math.PI) / 180;
        const rad = R * f * (i % 2 ? 0.91 : 1.05);
        return [cx + dx + Math.cos(a) * rad, cy + dy + Math.sin(a) * rad * 0.88];
      }),
    );
  const heart = [0, 1, 2].map((i) => {
    const a = ((rot + 20 + i * 120) * Math.PI) / 180;
    return swell([[cx, cy], [cx + Math.cos(a) * R * 0.22, cy + Math.sin(a) * R * 0.2], [cx + Math.cos(a) * R * 0.46, cy + Math.sin(a) * R * 0.4]], 5);
  });
  return [
    ink(corners(1, 12, 26), INK.umbria),
    ink(corners(1, 6, 13), INK.aceite),
    ink(corners(1), INK.pera),
    ink(corners(0.77), INK.paja),
    // rose printed thinly over straw makes the salmon of a plantain's flesh
    ink(corners(0.77), INK.rosa, 'opacity="0.5"'),
    ink(heart.join(""), INK.paja),
    ink(dots(r, 16, [cx - R * 0.4, cy - R * 0.36, cx + R * 0.4, cy + R * 0.36], [1.8, 3]), INK.cuero),
  ].join("");
}
