// Cacahuete: the waisted, netted shell, and one cracked open on its red-skinned
// kernels.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, place, smooth } from "../lib/shapes.mjs";

const POD = [[-112, -6], [-102, -42], [-70, -54], [-36, -44], [-4, -30], [28, -42], [64, -56], [100, -44], [118, -10], [106, 30], [72, 50], [32, 42], [0, 28], [-30, 40], [-68, 50], [-100, 32]];

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [
      nut(r, "a", [466, 128], -26, 1.06),
      nut(r, "b", [668, 92], 34, 1.0),
      nut(r, "c", [760, 244], -62, 0.98),
      nut(r, "d", [700, 468], 16, 1.04),
      cracked(r, [566, 298], -14, 1.3),
      nut(r, "e", [386, 250], 58, 0.84),
    ].join("");
  },
};

export default art;

/** The shell's surface is a net: ridges along it and across it. */
function net(P) {
  const along = [-30, -10, 10, 30].map((y) => brush(P([[-112, y * 0.3], [-64, y * 1.2], [0, y * 0.5], [64, y * 1.2], [116, y * 0.3]]), () => 4.6, 30)).join("");
  const across = [-84, -60, -36, -12, 12, 36, 60, 84].map((x) => brush(P([[x - 7, -56], [x + 5, 0], [x - 7, 56]]), () => 4.6, 16)).join("");
  return along + across;
}

function nut(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(POD));
  return [
    ink(smooth(P(POD.map(([x, y]) => [x + 9, y + 16]))), INK.key, 'opacity="0.36"'),
    ink(body, INK.canela),
    inside(`pea-${id}`, body, ink(smooth(P(POD.map(([x, y]) => [x * 0.94 - 8, y * 0.86 - 9]))), INK.arcilla) + ink(net(P), INK.cuero) + ink(smooth(P([[-90, -30], [-66, -42], [-44, -32], [-64, -24]])), INK.paja)),
  ].join("");
}

function cracked(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const outer = smooth(P(POD));
  const hollow = smooth(P(POD.map(([x, y]) => [x * 0.88, y * 0.78])));
  const kernel = (x, a) => {
    const K = (pts) => place(pts, P([[x, 0]])[0], rot + a, scale);
    const shape = smooth(K([[-42, -2], [-32, -26], [0, -34], [32, -26], [42, -2], [32, 22], [0, 32], [-32, 22]]));
    return ink(smooth(K([[-38, 6], [-28, -18], [4, -26], [36, -18], [48, 6], [36, 30], [4, 40], [-28, 30]])), INK.key, 'opacity="0.35"') + ink(shape, INK.vino) + ink(smooth(K([[-36, -6], [-26, -24], [0, -30], [26, -24], [36, -8], [20, 8], [-10, 12], [-30, 6]])), INK.ladrillo) + ink(brush(K([[-24, -16], [0, -22], [22, -16]]), (t) => 7 * Math.sin(Math.PI * t), 16), INK.coral) + ink(brush(K([[24, 14], [34, 4], [40, -4]]), [6, 2], 10), INK.cream);
  };
  return [
    ink(smooth(P(POD.map(([x, y]) => [x + 9, y + 16]))), INK.key, 'opacity="0.36"'),
    ink(outer, INK.arcilla),
    inside("shellrim", outer, ink(net(P), INK.cuero)),
    ink(hollow, INK.paja),
    inside("hollow", hollow, ink(smooth(P(POD.map(([x, y]) => [x * 0.88 + 9, y * 0.78 + 12]))), INK.cream)),
    kernel(-52, -8),
    kernel(50, 12),
  ].join("");
}
