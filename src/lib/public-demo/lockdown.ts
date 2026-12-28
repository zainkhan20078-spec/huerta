import { log } from "../log";
import { SHOP_VARIABLES } from "./shop-variables.mjs";

/**
 * Second lock of the public demo. The first is that its build has no code that opens a real
 * database (src/lib/supabase/server.ts) and refuses to be made beside a shop's variables
 * (scripts/build-public-demo.mjs). This runs once when a server starts (src/instrumentation.ts),
 * before any request: whatever the project holds by mistake is forgotten.
 */
export function lockDown(): void {
  const forgotten = SHOP_VARIABLES.filter((name) => process.env[name] !== undefined);
  for (const name of forgotten) delete process.env[name];
  log.info("public_demo.started", { ignored_variables: forgotten.length });
}
