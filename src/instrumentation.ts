import type { Instrumentation } from "next";
import { log } from "./lib/log";

/**
 * Next.js instrumentation hook (node_modules/next/dist/docs/app/api-reference/file-conventions/instrumentation.md).
 */

/**
 * Runs once when a server instance starts. In production it checks every environment
 * variable the app needs (assertProductionEnv, src/lib/env.ts) and throws ONE ConfigError
 * listing each problem, so a misconfigured deploy fails at start instead of at the first sale.
 *
 * It does nothing in development and demo mode, in the edge runtime, and during `next build`
 * (the build must pass with no env set; Next skips register() there too).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { assertProductionEnv } = await import("./lib/env");
  assertProductionEnv();
  const { assertNoOutsideCredentials } = await import("./lib/public-demo/startup");
  await assertNoOutsideCredentials();
}

/**
 * Every error Next.js catches outside route() and action(), mostly a page that failed to
 * render. The digest is the "Ref." the error screens show, so a user's report can be matched
 * to this log line.
 */
export const onRequestError: Instrumentation.onRequestError = (err, request, context) => {
  log.error("request.unhandled", { digest: digestOf(err), route_path: context.routePath, route_type: context.routeType, method: request.method }, err);
};

function digestOf(err: unknown): string | null {
  if (typeof err !== "object" || err === null || !("digest" in err)) return null;
  return typeof err.digest === "string" ? err.digest : null;
}
