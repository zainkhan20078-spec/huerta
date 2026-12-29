import { afterEach, expect, it, vi } from "vitest";
import { DraftStore, draftKey } from "@/lib/offline/drafts";
import { MemoryStorage } from "../support/memory-storage";

const DAY_MS = 24 * 60 * 60_000;
const start = Date.parse("2026-12-28T20:00:00.000Z");
const key = draftKey(3, "2026-12-28", "scale_sales");
let time = start;
const open = (storage: MemoryStorage) => new DraftStore(() => storage, () => time);

afterEach(() => {
  time = start;
  vi.restoreAllMocks();
});

it("half a sum is back after the page is loaded again, for its own shop, day and step only", () => {
  const storage = new MemoryStorage();
  expect(key).toBe("huerta.draft.3.2026-12-28.scale_sales");
  expect(open(storage).set(key, { total: "282,25+" })).toBe(true);
  const again = open(storage);
  expect(again.get(key)).toEqual({ total: "282,25+" });
  expect(again.get(key)).toBe(again.get(key));
  for (const other of [draftKey(1, "2026-12-28", "scale_sales"), draftKey(3, "2026-12-27", "scale_sales"), draftKey(3, "2026-12-28", "cash")]) expect(again.get(other)).toBeNull();
  again.clear(key);
  expect(again.get(key)).toBeNull();
  expect(open(storage).get(key)).toBeNull();
});

it("a draft is gone after 7 days, from the tablet too; one without a day stays", () => {
  const storage = new MemoryStorage();
  const prices = draftKey(3, null, "prices");
  const first = open(storage);
  first.set(key, "old");
  first.set(prices, [1]);
  storage.setItem("fruterias.deviceId", "pos-1");
  time = start + 8 * DAY_MS;
  const later = open(storage);
  expect([later.get(key), later.get(prices)]).toEqual([null, [1]]);
  later.set(draftKey(3, "2027-01-05", "cash"), "new");
  expect(storage.getItem(key)).toBeNull();
  expect(storage.getItem(prices)).not.toBeNull();
  expect(storage.getItem("fruterias.deviceId")).toBe("pos-1");
});

it("what the browser will not store stays on screen, and says it is not kept", () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const storage = new MemoryStorage();
  const drafts = open(storage);
  drafts.set(key, "5");
  storage.full = true;
  expect(drafts.set(key, "59")).toBe(false);
  expect(drafts.get(key)).toBe("59");
  const blocked = new DraftStore(() => null);
  expect(blocked.set(key, "1")).toBe(false);
  expect(blocked.get(key)).toBe("1");
});

it("unreadable is none, and another tab's change is taken", () => {
  const storage = new MemoryStorage();
  storage.setItem(key, "{broken");
  const drafts = open(storage);
  const heard = vi.fn();
  drafts.subscribe(heard);
  expect(drafts.get(key)).toBeNull();
  open(storage).set(key, "592,40");
  drafts.forget(key);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(drafts.get(key)).toBe("592,40");
});
