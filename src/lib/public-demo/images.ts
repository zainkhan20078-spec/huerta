import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { log } from "../log";
import { unpackImage } from "./image-codec.mjs";
import { currentTradingDay } from "./trade";

/**
 * The days the build made ready: for each, the database as a server has it that morning, before anything
 * of the day itself (DemoShop.image). A server then only adds today's trade. A day without one, because
 * the demo has not been published for some weeks, is built from the catalogue as ever.
 */

const IndexSchema = z.object({
  /** The holidays, which decide which day is current. */
  closed: z.array(z.string()),
  /** Trading days that have a file of their own, "YYYY-MM-DD". */
  days: z.array(z.string()),
});

export function imageFor(now: number, catalogue: Uint8Array, folder = path.join(process.cwd(), ".public-demo", "days")): { day: string; data: Uint8Array<ArrayBuffer> } | null {
  try {
    const index = path.join(folder, "index.json");
    if (!existsSync(index)) return null;
    const { closed, days } = IndexSchema.parse(JSON.parse(readFileSync(index, "utf8")));
    const day = currentTradingDay(
      closed.map((date) => ({ date, multiplier: 1, categories: [], productIds: [], closed: true })),
      now,
    );
    if (!days.includes(day)) {
      log.info("public_demo.no_image", { day, last: days.at(-1) ?? null });
      return null;
    }
    return { day, data: new Uint8Array(unpackImage(readFileSync(path.join(folder, `${day}.zst`)), catalogue)) };
  } catch (err) {
    log.warn("public_demo.unreadable_image", {}, err);
    return null;
  }
}
