// Bottles, jars, tins and boxes: the two-plate body of the fresh produce, on things that stand on a shelf. No lettering:
// a label is blank paper with one drawn thing on it.
import { INK } from "./inks.mjs";
import { ink, inside } from "./print.mjs";
import { brush, dots, oval, poly, smooth } from "./shapes.mjs";

/** A rounded rectangle, corners `c`. */
export function box(x, y, w, h, c = 24) {
  return `M${x + c} ${y}H${x + w - c}Q${x + w} ${y} ${x + w} ${y + c}V${y + h - c}Q${x + w} ${y + h} ${x + w - c} ${y + h}H${x + c}Q${x} ${y + h} ${x} ${y + h - c}V${y + c}Q${x} ${y} ${x + c} ${y}Z`;
}

/** A body in its shade ink, the lit plate laid on it, offset up and left, inside its own outline. */
export const twoPlate = (id, d, shade, lit, dx = -26, dy = -12, over = "") => ink(d, shade) + inside(id, d, `<path d="${d}" fill="${lit}" transform="translate(${dx} ${dy})"/>${over}`);

/** The crescent of light down the lit side of a round thing. */
export const shine = (x, y, h, w = 16) => ink(brush([[x + 6, y], [x, y + h * 0.5], [x + 4, y + h]], (t) => w * Math.sin(Math.PI * (0.06 + t * 0.88))), INK.paper, 'opacity="0.55"');

/** A shadow on the shelf under a thing. */
export const shadow = (cx, cy, rx) => ink(smooth(oval(cx, cy, rx, rx * 0.13, { count: 10, jitter: 0 })), INK.key, 'opacity="0.3"');

/** A straight-sided bottle with shoulders, neck and cap; `fill` is what stands in it. */
export function bottle({ id, x, top, w, bottom, glass, fill, fillShade, cap, capShade }) {
  const neck = w * 0.34;
  const mid = x + w / 2;
  const body = smooth([
    [mid - neck / 2, top + 46, 1],
    [mid - neck / 2, top + 100],
    [x + 4, top + 170],
    [x, top + 215],
    [x, bottom - 26],
    [x + 26, bottom, 1],
    [x + w - 26, bottom, 1],
    [x + w, bottom - 26],
    [x + w, top + 215],
    [x + w - 4, top + 170],
    [mid + neck / 2, top + 100],
    [mid + neck / 2, top + 46, 1],
  ], { k: 1 / 8 });
  return [
    twoPlate(`${id}-glass`, body, fillShade, glass, -30, -8, `<rect x="${x - 20}" y="${top + 118}" width="${w - 14}" height="${bottom - top}" fill="${fill}"/>`),
    ink(box(mid - neck / 2 - 8, top + 36, neck + 16, 20, 6), capShade),
    ink(box(mid - neck / 2 - 4, top, neck + 8, 44, 10), capShade),
    ink(box(mid - neck / 2 - 4, top, neck - 8, 44, 10), cap),
  ].join("");
}

/** A glass jar with a screw lid. */
export function jar({ id, x, y, w, h, fill, fillShade, lid, lidShade }) {
  const d = box(x, y, w, h, Math.min(60, w * 0.2));
  return [
    twoPlate(`${id}-jar`, d, fillShade, fill, -30, -14),
    ink(box(x + 14, y - 50, w - 28, 62, 14), lidShade),
    ink(box(x + 14, y - 50, w - 70, 62, 14), lid),
  ].join("");
}

/** A paper label across a round thing. */
export const label = (id, x, y, w, h) => twoPlate(`${id}-label`, box(x, y, w, h, 10), INK.cream, INK.paper, -24, 0);

/** Loose small grains, for what is seen through glass. */
export const grains = (r, bounds, count, radius, colour) => ink(dots(r, count, bounds, radius), colour);

export const triangle = (points) => poly(points);
