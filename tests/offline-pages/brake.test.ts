import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "./browser";

vi.mock("@/lib/offline-pages/worker", async (original) => ({ ...(await original<object>()), WORKER_ALLOWED: false }));

afterEach(() => void vi.unstubAllGlobals());

describe("a release with the brake on (WORKER_ALLOWED = false)", () => {
  it("a till left open since the release before stores nothing more, and what it had goes", async () => {
    const { CopyMark } = await import("@/components/offline/CopyMark");
    const { COPIES } = await import("@/lib/offline-pages/worker");
    const { keepsCopies, renewCopy, setKeeping } = await import("@/lib/offline-pages/copy");
    const at = Date.now();
    const page = renderToStaticMarkup(createElement(CopyMark, { mark: { kind: "till", who: "staff-1", label: "Tienda 1", at, sessionEnd: at + 3_600_000 } as never }));
    const browser = fakeBrowser(() => new Response(`<html><head></head><body>${page}</body></html>`, { headers: { "content-type": "text/html" } }));
    for (const [name, value] of Object.entries(browser)) vi.stubGlobal(name, value);
    vi.stubGlobal("localStorage", browser.localStorage);
    await browser.navigator.serviceWorker.register();
    await (await browser.caches.open(COPIES)).put("/pos/1", new Response("copy"));
    setKeeping(true);

    expect(await renewCopy("/pos/1")).toBe("off");
    expect(browser.caches.all.has(COPIES)).toBe(false);
    expect(await browser.navigator.serviceWorker.getRegistrations()).toEqual([]);
    expect(keepsCopies()).toBe(false);
  });
});
