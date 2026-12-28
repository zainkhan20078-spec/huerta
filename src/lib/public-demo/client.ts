import "server-only";
import { createClient } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { isProduction } from "../env";
import type { Database } from "../supabase/database.types";
import type { ServiceClient } from "../supabase/server";
import { demoSecret } from "./config";
import { demoShop, isShopOpen, preparedRows } from "./engine";
import { cookieValues, VISITOR_COOKIE_SECONDS, VISITOR_COOKIES } from "./visitor";

/**
 * The public demo's database client: supabase-js as everywhere else, but its "network" is a
 * function call into ./engine.ts with the changes of the visitor who is asking. The address
 * does not exist and there is no key. The first answer counts: supabase-js would repeat a read that
 * failed or was refused three times, which only makes a busy demo busier.
 */
export function createDemoClient(): ServiceClient {
  return createClient<Database>("http://demo.invalid", "demo", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    db: { retry: false },
    global: { fetch: demoFetch },
  });
}

/** Opens this server's shop, if it is not open yet. */
export async function openDemoShop(): Promise<void> {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  await demoShop(demoSecret());
}

/**
 * The cookies of the visitor who is asking, and the internet address (Vercel writes this header
 * itself: a visitor cannot invent one). No cookies once the response has ended: a visitor left
 * before the page was complete, Next now refuses cookies(), and nobody reads what the page still
 * asks for.
 */
async function whoAsks() {
  try {
    return { jar: await cookies(), from: (await headers()).get("x-forwarded-for") ?? "" };
  } catch (err) {
    unstable_rethrow(err); // Next's own signal, not a failure
    return { jar: null, from: "" };
  }
}

async function demoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const [service, , ...segments] = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  // Nothing a visitor uploads is kept.
  if (service !== "rest") return Response.json({ statusCode: "404", error: "not_found", message: "The public demo stores no files" }, { status: 404 });

  const { jar, from } = await whoAsks();
  const cookie = VISITOR_COOKIES.map((name) => jar?.get(name)?.value ?? "").join("");
  // The first screens of a visitor who has changed nothing do not wait for the shop to open.
  if (cookie === "" && request.method === "GET" && !isShopOpen()) {
    const rows = preparedRows(`${segments.join("/")}?${url.searchParams.get("select")}`);
    if (rows) return Response.json(rows);
  }
  const shop = await demoShop(demoSecret());
  const answer = await shop.request({ method: request.method, segments, url, headers: request.headers, readBody: () => request.text(), role: "service_role" }, cookie, from);
  if (answer.cookie !== null && jar !== null) {
    cookieValues(answer.cookie).forEach((value, i) => {
      if (value === "") jar.delete(VISITOR_COOKIES[i]);
      else jar.set(VISITOR_COOKIES[i], value, { httpOnly: true, secure: isProduction(), sameSite: "lax", path: "/", maxAge: VISITOR_COOKIE_SECONDS });
    });
  }
  return answer.response;
}
