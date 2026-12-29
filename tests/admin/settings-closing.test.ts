import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ClosingDaysEditor } from "@/components/admin/settings/ClosingDaysEditor";
import { FeatureSettings } from "@/components/admin/settings/FeatureSettings";
import { cannotApply, planChange } from "@/lib/features/menu";
import { FEATURES } from "@/lib/features/registry";
import type { FeatureOverride } from "@/lib/features/resolve";
import type { FeatureMenu } from "@/lib/features/server";
import { normalizeShops } from "@/lib/shops";

/** "Funciones" for a shop on its scale: closing days proposed, the till's warnings, what cannot apply folded. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/app/admin/ajustes/actions", () => ({ changeFeatureSwitches: vi.fn(), restoreFeatureDefaults: vi.fn() }));
vi.mock("@/components/admin/settings/actions", () => ({ saveClosingDays: vi.fn() }));

const SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
const text = (page: string) => page.replace(/<[^>]+>/g, "\n").replace(/\n+/g, " ").replaceAll("\u00a0", " ");
const editor = (weekdays: Array<number[] | null>) => renderToStaticMarkup(createElement(ClosingDaysEditor, { shops: SHOPS.map((s, i) => ({ id: s.id, name: s.name, weekdays: weekdays[i] })) }));
const marked = (page: string) => [...page.matchAll(/aria-pressed="true" aria-label="([^"]+)"/g)].map((m) => m[1]);

describe("closing days (test 19)", () => {
  it("propose Sunday where nobody has said, and say that it is not saved", () => {
    const page = editor([null, null, null]);
    expect(marked(page)).toEqual(["Tienda 1, domingo", "Tienda 2, domingo", "Tienda 3, domingo"]);
    expect(text(page)).toMatch(/Hemos marcado el domingo en\s+las tres\s*\. Cambia lo que haga falta y guarda\./);
  });

  it("name the shop the proposal is about", () => {
    expect(text(editor([[0], [], null]))).toMatch(/Hemos marcado el domingo en\s+la Tienda 3\s*\. Cambia/);
  });

  it("mark nothing and propose nothing once a shop is said to open every day", () => {
    const page = editor([[], [], []]);
    expect(marked(page)).toEqual([]);
    expect(page).not.toContain("Hemos marcado");
  });
});

const on = (key: FeatureOverride["key"], shop_id: number | null): FeatureOverride => ({ key, shop_id, enabled: true, baseline: true });
const tills = [1, 2, 3].map((s) => on("till", s));
const shopName = (id: number) => `Tienda ${id}`;

describe("turning a till off (test 20)", () => {
  it("keeps the released warning while totals are not typed", () => {
    expect(planChange(tills, "till", 2, false, shopName).notes).toEqual([FEATURES.till.offWarning]);
  });

  it("says where to put the total where totals are typed, and promises no counting before there is one", () => {
    // Both are still unfinished: switched on here as they will be.
    const unfinished = (["close_shop", "scale_sales"] as const).map((key) => FEATURES[key] as { pending?: true });
    for (const spec of unfinished) delete spec.pending;
    try {
      const { notes } = planChange([...tills, on("close_shop", 2), on("scale_sales", 2)], "till", 2, false, shopName);
      expect(notes).toEqual([
        "Quien esté cobrando termina su ticket antes. Al cerrar, apunta el total de cada balanza. Sin las ventas producto a producto, Huerta no sabe cuánto queda de cada cosa.",
        "Mejor con la tienda cerrada: si hoy ya se ha cobrado en la tablet, el total de hoy solo lo puedes apuntar tú.",
      ]);
    } finally {
      for (const spec of unfinished) spec.pending = true;
    }
  });
});

describe("what needs a till where no shop has one", () => {
  const menu = (overrides: FeatureOverride[]) => renderToStaticMarkup(createElement(FeatureSettings, { menu: { overrides, revision: 0, changes: [] } as FeatureMenu, shops: SHOPS, thisDevice: null, today: "2026-12-28" }));

  it("is folded away, and back as soon as one has", () => {
    expect([cannotApply([], "payment_cash"), cannotApply([], "waste"), cannotApply([on("till", 1)], "payment_cash")]).toEqual([true, false, false]);
    expect(menu([])).toContain("<details");
    expect(menu([])).toContain("Necesitan la caja, y ninguna tienda la tiene encendida.");
    expect(menu(tills)).not.toContain("<details");
  });
});
