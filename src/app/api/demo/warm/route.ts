/**
 * Public demo only: opens the shop of the server that answers (src/components/demo/DemoWarmUp.tsx).
 * The pages open it themselves (DemoShell). This reaches the server of the API routes, which the
 * till asks for its stock and sends its sales to. It reads nothing about who asks and tells nothing.
 * A real shop answers 404, and its build has none of the demo in it.
 */
export async function POST(): Promise<Response> {
  if (process.env.PUBLIC_DEMO !== "1") return new Response(null, { status: 404 });
  // "require": the build of a real shop then leaves the demo out (src/lib/public-demo/config.ts).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openDemoShop } = require("@/lib/public-demo/client") as typeof import("@/lib/public-demo/client");
  await openDemoShop();
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
