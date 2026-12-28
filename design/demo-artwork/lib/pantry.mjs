// Shop fittings and shared kernels for the dry goods: what tells one heap of small
// brown things from another is as much the sack, scoop, bowl or paper cone.
import { INK } from "./inks.mjs";
import { ink, inside } from "./print.mjs";
import { brush, dots, oval, place, smooth } from "./shapes.mjs";

const n = (v) => Math.round(v * 10) / 10;

/** Cross-woven sacking, clipped to the shape `d` inside `box`. */
export function weave(r, id, d, [x0, y0, x1, y1], color = INK.cuero, step = 17) {
  let lines = "";
  for (let y = y0; y < y1; y += step) {
    for (let x = x0 - 40; x < x1; x += 74) {
      lines += brush([[x + r() * 20, y + r() * 5], [x + 36, y + (r() - 0.5) * 6], [x + 70 + r() * 10, y + r() * 5]], () => 3.4, 6);
    }
  }
  for (let x = x0; x < x1; x += step * 1.3) {
    for (let y = y0 - 30; y < y1; y += 66) {
      lines += brush([[x + r() * 5, y + r() * 16], [x + (r() - 0.5) * 6, y + 32], [x + r() * 5, y + 60 + r() * 10]], () => 3.4, 6);
    }
  }
  return inside(id, d, ink(lines, color, 'opacity="0.55"'));
}

/** The rolled mouth of a sack along the open path `line`. */
export function roll(r, line, width, fill = INK.arcilla, shade = INK.cuero) {
  const under = line.map(([x, y]) => [x + width * 0.1, y + width * 0.24]);
  let stitches = "";
  for (let i = 0; i < 26; i++) {
    const u = (i + 0.5) / 26;
    const s = u * (line.length - 1);
    const k = Math.min(line.length - 2, Math.floor(s));
    const t = s - k;
    const x = line[k][0] + (line[k + 1][0] - line[k][0]) * t;
    const y = line[k][1] + (line[k + 1][1] - line[k][1]) * t;
    const dx = line[k + 1][0] - line[k][0];
    const dy = line[k + 1][1] - line[k][1];
    const m = Math.hypot(dx, dy) || 1;
    const [nx, ny] = [-dy / m, dx / m];
    stitches += brush([[x - nx * width * 0.34, y - ny * width * 0.34], [x + (r() - 0.5) * 6, y], [x + nx * width * 0.34, y + ny * width * 0.34]], () => 3.6, 4);
  }
  return ink(brush(under, () => width, 60), shade) + ink(brush(line, () => width, 60), fill) + ink(stitches, shade, 'opacity="0.6"');
}

/**
 * A terracotta dish seen from above and in front. Returns the parts to draw
 * before and after what it holds.
 */
export function clayDish(r, cx, cy, rx, ry) {
  const ring = (dx, dy, fx, fy = fx) => smooth(oval(cx + dx, cy + dy, rx * fx, ry * fy, { count: 14, jitter: 0.008, r }));
  const lip = [];
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI;
    lip.push([cx + Math.cos(a) * rx * 0.93, cy + Math.sin(a) * ry * 0.9]);
  }
  return {
    back: [
      ink(ring(14, 46, 1.0), INK.key, 'opacity="0.4"'),
      ink(ring(0, 34, 0.96), INK.ladrillo),
      ink(ring(0, 0, 1), INK.teja),
      ink(ring(0, 6, 0.87, 0.85), INK.siena),
      ink(ring(8, 14, 0.8, 0.76), INK.ladrillo),
    ].join(""),
    front: ink(brush(lip, (t) => 6 + 20 * Math.sin(Math.PI * t), 60), INK.teja) + ink(brush(lip.map(([x, y]) => [x, y + 4]), (t) => 7 * Math.sin(Math.PI * t), 60), INK.canela),
  };
}

/** A turned wooden scoop, handle running off to the upper right. */
export function woodScoop(r, cx, cy, scale = 1) {
  const P = (pts) => place(pts, [cx, cy], 0, scale);
  const shell = P([[-196, -6], [-150, -72], [-40, -104], [84, -96], [152, -52], [160, 14], [118, 78], [20, 112], [-92, 108], [-170, 66]]);
  const hollow = P([[-176, -4], [-132, -58], [-34, -84], [76, -78], [134, -40], [138, 6], [100, 48], [10, 72], [-86, 72], [-152, 40]]);
  const lip = P([[-188, 10], [-150, 58], [-84, 84], [12, 88], [104, 58], [148, 8]]);
  return {
    back: [
      ink(smooth(shell.map(([x, y]) => [x + 16, y + 28])), INK.key, 'opacity="0.38"'),
      ink(brush(P([[126, -38], [210, -92], [300, -150], [352, -178]]), [62 * scale, 50 * scale]), INK.cuero),
      ink(brush(P([[140, -52], [222, -106], [330, -176]]), [12 * scale, 9 * scale]), INK.arcilla),
      ink(smooth(shell), INK.cuero),
      ink(smooth(hollow), INK.nogal),
    ].join(""),
    front: [
      ink(brush(lip, (t) => (12 + 34 * Math.sin(Math.PI * t)) * scale, 50), INK.cuero),
      ink(brush(lip.map(([x, y]) => [x, y - 7 * scale]), (t) => 10 * scale * Math.sin(Math.PI * t), 50), INK.arcilla),
      ink(brush(P([[-132, 76], [-40, 98], [60, 88]]), (t) => 5 * Math.sin(Math.PI * t)) + brush(P([[-96, 92], [0, 106], [46, 100]]), (t) => 4 * Math.sin(Math.PI * t)), INK.siena),
    ].join(""),
  };
}

/** A grocer's paper cone, striped, with no lettering. Mouth centre (cx, cy). */
export function paperCone(r, id, cx, cy, rx, ry, tip, stripe = INK.coral) {
  const mouth = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    mouth.push([cx + Math.cos(a) * rx * (1 + (r() - 0.5) * 0.05), cy + Math.sin(a) * ry * (1 + (r() - 0.5) * 0.08)]);
  }
  const front = [];
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI;
    front.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  const body = `M${n(cx + rx)} ${n(cy)}L${n(tip[0])} ${n(tip[1])}L${n(cx - rx)} ${n(cy)}${front
    .slice()
    .reverse()
    .map(([x, y]) => `L${n(x)} ${n(y)}`)
    .join("")}Z`;
  let stripes = "";
  for (let i = -6; i < 12; i++) {
    const x = cx - rx + i * rx * 0.36;
    stripes += brush([[x, cy - 40], [x + rx * 0.55, cy + (tip[1] - cy) * 0.5], [x + rx * 1.1, tip[1] + 40]], () => rx * 0.11, 12);
  }
  const fold = brush([[cx + rx * 0.42, cy + ry * 0.9], [(cx + tip[0]) / 2 + rx * 0.16, (cy + tip[1]) / 2], tip], [10, 3], 20);
  return {
    back: ink(smooth(mouth), INK.canela),
    front: [
      ink(body, INK.paper),
      inside(id, body, ink(stripes, stripe) + ink(`M${n(cx + rx * 0.42)} ${n(cy)}L${n(cx + rx + 30)} ${n(cy - 30)}L${n(tip[0] + 30)} ${n(tip[1])}L${n(tip[0])} ${n(tip[1])}Z`, INK.key, 'opacity="0.16"')),
      ink(fold, INK.canela),
      ink(brush(front, () => 13, 50), INK.paper),
      ink(brush(front.map(([x, y]) => [x, y + 9]), () => 5, 50), INK.canela),
    ].join(""),
  };
}

// One lobe of a walnut kernel, right-hand side of the bridge.
const LOBE = [
  [8, -82], [34, -96], [58, -82], [86, -84], [100, -58], [92, -38], [114, -18], [106, 10], [118, 36],
  [98, 54], [102, 80], [74, 94], [48, 84], [28, 98], [8, 80], [20, 46], [8, 16], [22, -14], [10, -46],
];
const FOLDS = [
  [[24, -70], [50, -54], [42, -28], [70, -14]],
  [[72, -66], [70, -40], [92, -24]],
  [[30, 2], [54, 12], [46, 38], [72, 48]],
  [[88, 6], [70, 24], [90, 40]],
  [[28, 62], [52, 62], [62, 84]],
];

/** A shelled walnut half: two folded lobes on a narrow bridge, in its tan skin. */
export function walnutHalf(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const lobe = (side) => {
    const flip = (pts) => pts.map(([x, y]) => [x * side, y]);
    const shape = smooth(P(flip(LOBE)));
    let dark = "";
    let lit = "";
    for (const f of FOLDS) {
      const line = P(flip(f));
      lit += brush(line.map(([x, y]) => [x + 6 * scale, y + 6 * scale]), (t) => 9 * scale * Math.sin(Math.PI * t), 20);
      dark += brush(line, (t) => (10 * Math.sin(Math.PI * t) + 2) * scale, 20);
    }
    return [
      ink(shape, INK.cuero),
      inside(
        `${id}-${side > 0 ? "r" : "l"}`,
        shape,
        ink(smooth(P(flip(LOBE).map(([x, y]) => [x * 0.92 - 7, y * 0.94 - 8]))), INK.arcilla) + ink(lit, INK.paja) + ink(dark, INK.siena) + ink(dots(r, 34, [at[0] - 130 * scale, at[1] - 110 * scale, at[0] + 130 * scale, at[1] + 110 * scale], [1.6, 3]), INK.cuero),
      ),
    ].join("");
  };
  return [lobe(1), lobe(-1), ink(brush(P([[0, -68], [3, -10], [-2, 40], [0, 68]]), [13 * scale, 9 * scale]), INK.siena), ink(smooth(oval(...P([[0, -4]])[0], 9 * scale, 16 * scale, { count: 6, rot, r })), INK.cuero)].join("");
}
