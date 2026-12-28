import "server-only";
import { ConfigError } from "../env";
import { isPublicDemoRequested } from "./config";
import { isPublicDemo } from "./state";

/**
 * The public demo refuses to start while it holds credentials that reach a paid service or a
 * real phone. Called once per server instance (src/instrumentation.ts).
 */

const FORBIDDEN = ["GEMINI_API_KEY", "TELEGRAM_BOT_TOKEN", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"] as const;

export async function assertNoOutsideCredentials(): Promise<void> {
  if (!isPublicDemoRequested()) return;
  const present = FORBIDDEN.filter((name) => process.env[name]?.trim());
  // Both keys, as everywhere: a real shop with the flag set by mistake keeps starting.
  if (present.length === 0 || !(await isPublicDemo())) return;
  throw new ConfigError(`The public demo must not hold real credentials: remove ${present.join(", ")}.`);
}
