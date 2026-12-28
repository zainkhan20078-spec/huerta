// Ají amarillo, the Peruvian chilli: long, tapering, wrinkled below the shoulders and, for all its
// name, a deep egg-yolk orange. One is split to show the seeds on their pale rib.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, smooth, spine } from "../lib/shapes.mjs";
import { pip, stalk } from "../veg-lib.mjs";

const art = {
  ground: INK.vino,
  draw(r) {
    return [
      split(r, [[746, 140], [758, 262], [732, 382], [672, 470], [590, 534]], 122),
      chilli(r, "b", [[690, 66], [656, 170], [596, 268], [546, 368], [488, 420]], 104),
      chilli(r, "a", [[648, 46], [552, 92], [486, 184], [414, 232], [346, 330]], 112),
    ].join("");
  },
};

export default art;

/** Broad just below the stalk, then a long uneven taper to the tip. */
const taper = (width) => (t) => width * Math.min(1, 0.55 + t * 3.6) * Math.pow(Math.max(0, 1 - 0.9 * Math.pow(t, 1.7)), 0.85) * (1 + 0.07 * Math.sin(t * 23) * (1 - t));

/** The stalk, leaving the shoulder against the run of the fruit. */
function top(line, width) {
  const [a, b] = spine(line, 30);
  const [ux, uy] = [a.x - b.x, a.y - b.y];
  const m = Math.hypot(ux, uy);
  const out = (d, side = 0) => [a.x + (ux / m) * d - (uy / m) * side, a.y + (uy / m) * d + (ux / m) * side];
  return [
    stalk([out(10), out(48, -4), out(70, -30)], [24, 13], INK.olivo, INK.lima),
    ink(brush([out(2, -width * 0.34), out(18), out(2, width * 0.34)], [width * 0.18, width * 0.18]), INK.olivo),
    ink(smooth([out(20), out(-2, -width * 0.3), out(-16, -width * 0.14, 1), out(-6), out(-20, width * 0.14), out(-2, width * 0.3)]), INK.olivo),
  ].join("");
}

function chilli(r, id, line, width) {
  const w = taper(width);
  const body = brush(line, w, 64);
  const shifted = (k) => line.map(([x, y]) => [x - width * k * 0.7, y - width * k]);
  const points = spine(line, 60);
  // short creases running along the shoulder, where the skin puckers
  let creases = "";
  for (let i = 0; i < 9; i++) {
    const p = points[4 + i * 4];
    const side = (r() - 0.5) * w(p.t) * 0.7;
    const [x, y] = [p.x - p.ty * side, p.y + p.tx * side];
    const len = 26 + r() * 30;
    creases += brush([[x, y], [x + p.tx * len * 0.5 + (r() - 0.5) * 12, y + p.ty * len * 0.5], [x + p.tx * len, y + p.ty * len]], (t) => 8 * Math.sin(Math.PI * t) + 0.8, 14);
  }
  return [
    ink(body, INK.teja),
    inside(
      `aji-${id}`,
      body,
      ink(brush(shifted(0.12), (t) => w(t) * 0.86, 64), INK.naranja) +
        ink(brush(shifted(0.2), (t) => w(t) * 0.5, 64), INK.oro) +
        ink(creases, INK.teja, 'opacity="0.85"') +
        ink(brush(shifted(0.28).slice(0, 4), (t) => 15 * Math.sin(Math.PI * t), 40), INK.limon) +
        ink(dots(r, 34, [330, 40, 830, 560], [1.8, 3], (x, y) => Math.max(0, (x + y - 700) / 500)), INK.teja),
    ),
    top(line, width),
  ].join("");
}

/** Lengthways: orange walls, a pale rib down the middle and flat cream seeds along it. */
function split(r, line, width) {
  const w = taper(width);
  const points = spine(line, 60);
  let seeds = "";
  for (let i = 3; i < 36; i += 2) {
    const p = points[i];
    const side = (i % 4 === 1 ? 1 : -1) * w(p.t) * (0.1 + r() * 0.1);
    seeds += pip(p.x - p.ty * side, p.y + p.tx * side, 11.5, 9, r() * 90);
  }
  return [
    ink(brush(line.map(([x, y]) => [x + 9, y + 14]), w, 64), INK.ladrillo),
    ink(brush(line, w, 64), INK.teja),
    ink(brush(line, (t) => w(t) * 0.78, 64), INK.oro),
    ink(brush(line, (t) => w(t) * 0.56, 64), INK.naranja),
    ink(brush(line.slice(0, 4), (t) => 36 * (1 - t) + 4, 40), INK.paja),
    ink(seeds, INK.cream),
    top(line, width),
  ].join("");
}
