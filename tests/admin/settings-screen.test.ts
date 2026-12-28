import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FeatureSettings } from "@/components/admin/settings/FeatureSettings";
import { FEATURE_KEYS, FEATURES } from "@/lib/features/registry";
import type { FeatureMenu } from "@/lib/features/server";
import { normalizeShops } from "@/lib/shops";

/** /admin/ajustes: every feature on one row, with a switch per shop or one for all. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/app/admin/ajustes/actions", () => ({ changeFeatureSwitches: vi.fn(), restoreFeatureDefaults: vi.fn() }));

const shops = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
const change = (i: number) => ({ id: String(i), key: "till", shop_id: 3, old_enabled: true, new_enabled: false, changed_at: "2026-12-28T09:05:00.000Z", changed_from: null });
const screen = (over: Partial<FeatureMenu> = {}) =>
  renderToStaticMarkup(createElement(FeatureSettings, { menu: { overrides: [], revision: 0, changes: [], ...over } as unknown as FeatureMenu, shops, thisDevice: null, today: "2026-12-28" }));
const row = (page: string, key: keyof typeof FEATURES) => new RegExp(`<article aria-labelledby="feature-${key}"[\\s\\S]*?</article>`).exec(page)?.[0] ?? "";
const switches = (html: string) => (html.match(/role="switch"/g) ?? []).length;

describe("Funciones", () => {
  it("shows every feature, with three switches where the shops can differ and one where they cannot", () => {
    const page = screen();
    for (const key of FEATURE_KEYS) expect([key, switches(row(page, key))]).toEqual([key, FEATURES[key].locked !== undefined ? 0 : FEATURES[key].perShop ? 3 : 1]);
  });

  it("offers no switch for what can never be switched off, and says why", () => {
    const pin = row(screen(), "pin_access");
    expect(pin).toContain("Siempre activa");
    expect(pin).toContain("Sin PIN cualquiera podría cobrar");
    expect(pin).not.toContain("Siempre activo");
  });

  it("says in which shop something does not work, and what it waits for", () => {
    const tillsOn = (...ids: number[]) => row(screen({ overrides: ids.map((shop_id) => ({ key: "till", shop_id, enabled: true })) }), "payment_cash");
    expect(tillsOn(1, 2)).toContain("En la Tienda 3 no funciona mientras «Caja de la tienda» esté apagado.");
    expect(tillsOn(1)).toContain("En las tiendas 2 y 3 no funciona mientras");
    expect(tillsOn()).toContain("Necesita: «Caja de la tienda». No funciona mientras «Caja de la tienda» esté apagado.");
    expect(tillsOn(1, 2, 3)).not.toContain("no funciona");
  });

  it("lists ten changes before the rest, without middle dots", () => {
    const page = screen({ changes: Array.from({ length: 12 }, (_, i) => change(i)) as unknown as FeatureMenu["changes"] });
    expect(page).toContain("Ver los otros 2");
    expect(page).toContain("Encargado, hoy 10:05");
    expect(page).not.toContain(" · ");
  });

  it("says nothing of the machine that reads the photos", () => {
    expect(screen()).not.toMatch(/\bIA\b/);
  });
});
