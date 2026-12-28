import "server-only";
import { z } from "zod";
import { log } from "../log";
import { readRows } from "../supabase/read";
import { demoDb, isPublicDemo } from "./state";

/**
 * Lazy catch-up of the public demo's fake trade (supabase/demo/setup.sql, public_demo_tick).
 * The database does the work and the guarding (one tick at a time, rate limit, bounded
 * backfill); this only repeats it while the history is behind, within a time budget.
 */

/** Per server instance: do not even ask the database more often than this. */
export const MIN_INTERVAL_MS = 30_000;
export const MAX_TICKS_PER_VISIT = 20;
export const BUDGET_MS = 15_000;

export const TickResultSchema = z.object({
  status: z.enum(["ok", "busy", "throttled", "empty", "not_demo"]),
  sales: z.number().int().optional(),
  deliveries: z.number().int().optional(),
  caught_up: z.boolean().optional(),
});
export type TickResult = z.infer<typeof TickResultSchema>;

let lastRunAt = Number.NEGATIVE_INFINITY;

export function resetSimulationThrottle(): void {
  lastRunAt = Number.NEGATIVE_INFINITY;
}

async function tick(): Promise<TickResult> {
  // Set by next.config.ts from the files in public/demo/products (./image-files.ts).
  const images = (process.env.DEMO_PRODUCT_IMAGES ?? "").split(",").filter(Boolean);
  return readRows("rpc:public_demo_tick", TickResultSchema, await demoDb().rpc("public_demo_tick", { p_images: images }));
}

/** Never throws: a page visit must not fail because the simulation did. */
export async function runDemoCatchUp(now: () => number = Date.now): Promise<void> {
  try {
    const startedAt = now();
    if (startedAt - lastRunAt < MIN_INTERVAL_MS) return;
    if (!(await isPublicDemo())) return;
    lastRunAt = startedAt;
    for (let i = 0; i < MAX_TICKS_PER_VISIT && now() - startedAt < BUDGET_MS; i++) {
      const result = await tick();
      if (result.status !== "ok" || result.caught_up !== false) return;
    }
    // Still behind: the next visit carries on at once.
    lastRunAt = Number.NEGATIVE_INFINITY;
  } catch (err) {
    log.warn("public_demo.catch_up_failed", {}, err);
  }
}
