import { describe, expect, it } from "vitest";
import { fetchWithTimeout } from "@/lib/supabase/server";

/** A fetch that never answers: it settles only when its signal aborts. */
function hangingFetch(seen: { signal?: AbortSignal | null }) {
  return (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.signal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  };
}

describe("fetchWithTimeout (service client: PostgREST and Storage are both bounded)", () => {
  it("aborts a hanging request with a TimeoutError after the timeout", async () => {
    const seen: { signal?: AbortSignal | null } = {};
    await expect(fetchWithTimeout(20, hangingFetch(seen))("https://db.example/rest/v1/x")).rejects.toMatchObject({ name: "TimeoutError" });
    expect(seen.signal?.aborted).toBe(true);
  });

  it("still honours the caller's own signal, before the timeout", async () => {
    const seen: { signal?: AbortSignal | null } = {};
    const caller = new AbortController();
    const pending = fetchWithTimeout(60_000, hangingFetch(seen))("https://db.example/storage/v1/object/x", { method: "POST", signal: caller.signal });
    caller.abort(new DOMException("cancelled", "AbortError"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("passes the request through untouched otherwise", async () => {
    const calls: Array<{ input: RequestInfo | URL; method?: string }> = [];
    const ok = fetchWithTimeout(1_000, async (input, init) => {
      calls.push({ input, method: init?.method });
      return new Response("ok");
    });
    expect(await (await ok("https://db.example/rest/v1/rpc/x", { method: "POST" })).text()).toBe("ok");
    expect(calls).toEqual([{ input: "https://db.example/rest/v1/rpc/x", method: "POST" }]);
  });
});
