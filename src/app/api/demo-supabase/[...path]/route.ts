import { handleDemoSupabaseRequest } from "@/lib/demo/handler";

/**
 * Local demo backend (docs/DEMO.md): emulates Supabase REST + Storage on an in-process
 * PGlite database when DEMO_MODE=1 (never in production). 404 for everything otherwise.
 */

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

async function handle(request: Request, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  return handleDemoSupabaseRequest(request, path);
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
