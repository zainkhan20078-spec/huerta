import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetOwner, isOwnersKey } from "@/lib/client/owner-keys";
import { fakeBrowser } from "../offline-pages/browser";

/** As they are in a browser: written out, so that a key renamed in the code is noticed here. */
const OWNERS = ["huerta.cierre.visto", "frt.admin.draftEdits.v1", "huerta.compra.2026-12-29", "huerta.draft.3.2026-12-28.productos"];
const STAYS = [
  // Waits to be sent.
  "fruterias-pos.pendingSales",
  "fruterias-pos.failedSales",
  "huerta.pedido.2026-12-29",
  // The till's and the device's.
  "huerta.draft.1.2026-12-28.cash",
  "huerta.draft.1.always.prices",
  "huerta.charged.1",
  "fruterias.deviceId",
  "fruterias.features",
  "fruterias.scale.settings",
  "huerta.shop-tablet",
];

let storage: Storage;
const told: (string | null)[] = [];
beforeEach(() => {
  const browser = fakeBrowser(() => new Response());
  storage = browser.localStorage;
  told.length = 0;
  vi.stubGlobal("StorageEvent", class { constructor(readonly type: string, readonly init: { key: string }) {} });
  vi.stubGlobal("window", { localStorage: storage, dispatchEvent: (event: { init: { key: string } }) => told.push(event.init.key) });
  for (const key of [...OWNERS, ...STAYS]) storage.setItem(key, "{}");
});
afterEach(() => void vi.unstubAllGlobals());

describe("what the owner leaves in the browser", () => {
  it("goes, every figure of his, and nothing that waits to be sent or is the till's", () => {
    forgetOwner();
    expect(Object.keys(storage).sort()).toEqual([...STAYS].sort());
    expect(told.sort()).toEqual([...OWNERS].sort());
  });

  it("a browser that refuses its storage does not stop «Salir»", () => {
    vi.stubGlobal("window", { get localStorage() { throw new DOMException("denied", "SecurityError"); } });
    expect(forgetOwner).not.toThrow();
  });

  it("knows its keys", () => {
    expect(OWNERS.every(isOwnersKey)).toBe(true);
    expect(STAYS.some(isOwnersKey)).toBe(false);
  });
});
