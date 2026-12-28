// Moves the clock of a server started with clock.cjs.
import fs from "node:fs";
import path from "node:path";

export function serverClock(folder) {
  const file = path.join(folder, "clock.txt");
  let offset = 0;
  fs.writeFileSync(file, "0");
  return {
    file,
    preload: ["--require", `"${path.join(import.meta.dirname, "clock.cjs").replaceAll("\\", "/")}"`],
    now: () => new Date(Date.now() + offset),
    /** Sets the clock to `instant` (a Date or ISO string with its zone). */
    async set(instant) {
      offset = new Date(instant).getTime() - Date.now();
      fs.writeFileSync(file, String(offset));
      await new Promise((r) => setTimeout(r, 300));
    },
  };
}
