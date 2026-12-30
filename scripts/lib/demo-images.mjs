/**
 * The public demo's days, made in its build (scripts/build-public-demo.mjs): for each of the coming
 * trading days the database as a server would have built it that morning, by the same code, stored in
 * .public-demo/days/ with an index. So the first visitor of a new server waits for today's trade alone.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { packImage, unpackImage } from "../../src/lib/public-demo/image-codec.mjs";

/** Some six weeks: then the demo builds each day itself again until it is published anew. Some 1.2 MB each. */
export const IMAGE_DAYS = 35;

const engine = async () => {
  await import("./load-typescript.mjs");
  return import("../../src/lib/public-demo/engine.ts");
};

/**
 * @param {Uint8Array} catalogue the data folder of buildShop()
 * @param {string} folder where the days go
 * @param {number} now
 */
export async function buildImages(catalogue, folder, now = Date.now(), count = IMAGE_DAYS) {
  const { DemoShop } = await engine();
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const shared = new Uint8Array(new SharedArrayBuffer(catalogue.length));
  shared.set(catalogue);
  const { closed, days } = await DemoShop.tradingDays(new Uint8Array(catalogue), now, count);
  // Each takes some hundred MB while it is made.
  const hands = Math.min(4, availableParallelism(), days.length);
  const todo = [...days];
  let bytes = 0;
  await Promise.all(
    Array.from(
      { length: hands },
      () =>
        new Promise((resolve, reject) => {
          const worker = new Worker(new URL(import.meta.url), { workerData: { catalogue: shared, folder } });
          const next = () => {
            const day = todo.shift();
            if (day === undefined) void worker.terminate().then(resolve);
            else worker.postMessage(day);
          };
          worker.on("message", (size) => {
            bytes += size;
            next();
          });
          worker.on("error", reject);
          next();
        }),
    ),
  );
  writeFileSync(path.join(folder, "index.json"), JSON.stringify({ closed, days }));
  return { days, bytes };
}

if (!isMainThread && parentPort) {
  const port = parentPort;
  const { catalogue, folder } = workerData;
  const { DemoShop } = await engine();
  port.on("message", async (day) => {
    const image = await DemoShop.image(new Uint8Array(catalogue), day);
    const file = path.join(folder, `${day}.zst`);
    writeFileSync(file, packImage(image, catalogue));
    // A build whose files cannot be read back must not be published.
    if (!unpackImage(readFileSync(file), catalogue).equals(image)) throw new Error(`The demo's image of ${day} does not read back`);
    port.postMessage(readFileSync(file).length);
  });
}
