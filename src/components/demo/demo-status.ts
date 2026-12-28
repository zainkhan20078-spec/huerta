import "server-only";
import { log } from "@/lib/log";
import { isPublicDemo } from "@/lib/public-demo/state";

/**
 * What this server shows: the public demo, a real shop, or a demo whose database cannot be
 * read yet (a cold start). Asleep, the demo strip stays and no PIN is shown. Only PUBLIC_DEMO=1
 * can ever be asleep: without it isPublicDemo() answers false without asking the database.
 */
export type DemoStatus = "demo" | "real" | "asleep";

export async function demoStatus(): Promise<DemoStatus> {
  try {
    return (await isPublicDemo()) ? "demo" : "real";
  } catch (err) {
    log.warn("public_demo.marker_unavailable", {}, err);
    return "asleep";
  }
}
