import { connection } from "next/server";
import { featureOn } from "@/lib/features/server";
import { workerScript } from "@/lib/offline-pages/worker";
import { isPublicDemo } from "@/lib/public-demo/config";

/**
 * GET /sw.js — the service worker of "Abrir sin red". Browsers that have one ask for it again at every load, so what is
 * answered here reaches them whatever their pages do: with the switch off, and in development, it is a worker that
 * deletes the stored pages and itself.
 */
export async function GET(): Promise<Response> {
  await connection();
  const on = process.env.NODE_ENV === "production" && (await featureOn("offline_pages"));
  return new Response(workerScript(on, isPublicDemo()), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" } });
}
