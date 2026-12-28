import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asOwner, asStaff, resetRequest } from "../support/session";

/** /admin/cierre is owner-only and reads the day asked for, never a future one. */

const loaded = vi.hoisted(() => ({ days: [] as string[], options: [] as unknown[], overrides: [] as Array<{ key: string; shop_id: number | null; enabled: boolean; baseline: boolean }> }));

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({}) }));
vi.mock("@/lib/features/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/features/server")>()),
  pageFeatureOverrides: async () => loaded.overrides,
}));
vi.mock("@/lib/day-close/data", () => ({
  loadDayClose: async (_client: unknown, day: string, options: unknown) => {
    loaded.days.push(day);
    loaded.options.push(options);
    throw new Error("loaded");
  },
}));

const { default: DayClosePage } = await import("@/app/admin/cierre/page");

const open = (dia?: string) => DayClosePage({ searchParams: Promise.resolve(dia === undefined ? {} : { dia }) });

beforeEach(() => {
  resetRequest();
  loaded.days.length = 0;
  loaded.options.length = 0;
  loaded.overrides = [];
  vi.useFakeTimers({ now: new Date("2027-03-28T23:30:00+02:00"), toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("/admin/cierre", () => {
  it("sends anyone but the owner to the PIN screen, keeping the chosen day", async () => {
    await expect(open("2027-03-01")).rejects.toThrow("redirect /login?next=%2Fadmin%2Fcierre%3Fdia%3D2027-03-01");
    await asStaff(1);
    await expect(open()).rejects.toThrow("redirect /login?next=%2Fadmin%2Fcierre");
    expect(loaded.days).toEqual([]);
  });

  it("opens on yesterday before 06:00, and on today when asked", async () => {
    await asOwner();
    vi.setSystemTime(new Date("2027-03-29T05:59:00+02:00"));
    await expect(open()).rejects.toThrow("loaded");
    await expect(open("2027-03-29")).rejects.toThrow("loaded");
    vi.setSystemTime(new Date("2027-03-29T06:00:00+02:00"));
    await expect(open()).rejects.toThrow("loaded");
    expect(loaded.days).toEqual(["2027-03-28", "2027-03-29", "2027-03-29"]);
  });

  it("reads off-list sales only while their notice is on", async () => {
    await asOwner();
    await expect(open()).rejects.toThrow("loaded");
    loaded.overrides = [{ key: "price_mismatch", shop_id: null, enabled: false, baseline: false }];
    await expect(open()).rejects.toThrow("loaded");
    expect(loaded.options.map((o) => (o as { priceMismatches?: boolean }).priceMismatches)).toEqual([true, false]);
  });

  it("loads today by default (Madrid), a past day when asked, and never a future one", async () => {
    await asOwner();
    for (const dia of [undefined, "2027-03-27", "2027-04-01", "nonsense"]) await expect(open(dia)).rejects.toThrow("loaded");
    expect(loaded.days).toEqual(["2027-03-28", "2027-03-27", "2027-03-28", "2027-03-28"]);
  });
});
