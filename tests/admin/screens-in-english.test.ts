import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardLoading } from "@/components/admin/dashboard/DashboardLoading";
import { TodaySales } from "@/components/admin/dashboard/TodaySales";
import { DayCloseLoading } from "@/components/admin/day-close/DayCloseLoading";
import { ClosedPurchase } from "@/components/admin/purchase/ClosedPurchase";
import { PurchaseLoading } from "@/components/admin/purchase/PurchaseLoading";
import { PurchaseWorkspace } from "@/components/admin/purchase/PurchaseWorkspace";
import { SCREENS_IN_ENGLISH } from "@/components/admin/screens-in-english";
import { FeatureSettings } from "@/components/admin/settings/FeatureSettings";
import { SettingsLoading } from "@/components/admin/settings/SettingsLoading";
import { UnloadingLoading } from "@/components/admin/unloading/UnloadingLoading";
import { buildDashboardDays } from "@/lib/admin/dashboard";
import type { FeatureMenu } from "@/lib/features/server";
import { purchaseView, SHOPS } from "../support/purchase-view";

/** The public demo says in one English line what each owner screen is for; a shop's build does not. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/app/admin/ajustes/actions", () => ({ changeFeatureSwitches: vi.fn(), restoreFeatureDefaults: vi.fn() }));
afterEach(() => vi.unstubAllEnvs());

const english = (screen: ReactElement) => [...renderToStaticMarkup(screen).matchAll(/<p lang="en"[^>]*>(.*?)<\/p>/g)].map((m) => m[1].replaceAll("&#x27;", "'"));
const purchase = (view = purchaseView()) => createElement(PurchaseWorkspace, { view, problem: null, demo: true });
const sales = { today: "2026-12-28", asOf: "2026-12-28T12:00:00Z", shops: SHOPS, days: buildDashboardDays({ today: "2026-12-28", shops: SHOPS, sales: [], costed: [], closures: new Map(), closingDays: [] }), priceMismatches: [], draftCount: 0 };
const settings = createElement(FeatureSettings, { menu: { overrides: [], revision: 0, changes: [] } as FeatureMenu, shops: SHOPS, thisDevice: null, today: "2026-12-28" });

describe("the owner's screens in the public demo", () => {
  it.each<[string, ReactElement, string[]]>([
    ["Resumen", createElement(TodaySales, { sales, next: { dayClose: null, buying: null } }), [SCREENS_IN_ENGLISH.dashboard]],
    ["Resumen, loading", createElement(DashboardLoading), [SCREENS_IN_ENGLISH.dashboard]],
    ["Descarga, loading", createElement(UnloadingLoading), [SCREENS_IN_ENGLISH.unloading]],
    ["Cierre, loading", createElement(DayCloseLoading), [SCREENS_IN_ENGLISH.dayClose]],
    // The wide screen and the phone's list.
    ["Compra", purchase(), [SCREENS_IN_ENGLISH.purchase, SCREENS_IN_ENGLISH.purchase]],
    ["Compra, loading", createElement(PurchaseLoading), [SCREENS_IN_ENGLISH.purchase, SCREENS_IN_ENGLISH.purchase]],
    ["Compra, another day", purchase(purchaseView({ day: "2026-12-30" })), [SCREENS_IN_ENGLISH.purchaseOtherDay, SCREENS_IN_ENGLISH.purchaseOtherDay]],
    ["Compra, a closed day", createElement(ClosedPurchase, { view: purchaseView({ day: "2027-01-01", now: new Date("2026-12-31T21:00:00+01:00") }), problem: null }), [SCREENS_IN_ENGLISH.purchaseClosed]],
    ["Funciones", settings, [SCREENS_IN_ENGLISH.settings]],
    ["Funciones, loading", createElement(SettingsLoading), [SCREENS_IN_ENGLISH.settings]],
  ])("%s: one line, and none in a shop", (_screen, element, lines) => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(english(element)).toEqual(lines);
    vi.stubEnv("PUBLIC_DEMO", "");
    expect(english(element)).toEqual([]);
  });
});
