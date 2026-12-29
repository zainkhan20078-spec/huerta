import { describe, expect, it } from "vitest";
import type { ShopId } from "@/lib/contracts";
import { blockedReason, defaultDifferences, describeEntry, describeWhen, describeWho, deviceRef, matchesSearch, planChange, restoreWarnings } from "@/lib/features/menu";
import { NO_OVERRIDES, type FeatureOverride } from "@/lib/features/resolve";

/** What the menu "Funciones" tells the owner. */

const shopName = (id: ShopId) => `Tienda ${id}`;
const off = (key: string, shop_id: number | null = null): FeatureOverride => ({ key, shop_id, enabled: false });
/** An installation that was already selling: its tills are on. */
const selling: FeatureOverride[] = [1, 2, 3].map((shop_id) => ({ key: "till", shop_id, enabled: true, baseline: true }));
const METROLOGY = "Antes de cobrar en la tablet, confirma con metrología (género al peso) y con tu gestor (tickets).";

describe("switching a till on", () => {
  it("asks first, with metrology and the gestor", () => {
    const plan = planChange(NO_OVERRIDES, "till", 1, true, shopName);
    expect(plan).toMatchObject({ confirm: true, title: "¿Encender «Caja de la tienda» en Tienda 1?", changes: [{ key: "till", shop_id: 1, enabled: true }] });
    // Only what needs a look is a note: that the tablets follow by themselves is not.
    expect(plan.notes).toEqual([METROLOGY]);
    expect(plan.onTablets).toContain("nunca a mitad de un ticket");
    expect(planChange(NO_OVERRIDES, "day_close", null, false, shopName).onTablets).toBeNull();
  });

  it("is never done in passing by switching a payment method on", () => {
    const plan = planChange([off("payment_card", 1)], "payment_card", 1, true, shopName);
    expect(plan.changes).toEqual([{ key: "payment_card", shop_id: 1, enabled: true }]);
    expect(plan.notes).toContain("Funcionará cuando enciendas «Caja de la tienda (Tienda 1)».");
    expect(plan.alsoOn).toEqual([]);
  });
});

describe("switching a till off", () => {
  it("says what stops and what keeps working, and asks first", () => {
    const plan = planChange([...selling, off("scale_sales", 2)], "till", 2, false, shopName);
    expect(plan).toMatchObject({ confirm: true, title: "¿Apagar «Caja de la tienda» en Tienda 2?", changes: [{ key: "till", shop_id: 2, enabled: false }] });
    expect(plan.stops).toEqual(["Caja de la tienda (Tienda 2)", "Cobro en efectivo (Tienda 2)", "Cobro con tarjeta (Tienda 2)", "Cobro con Bizum (Tienda 2)"]);
    expect(plan.keeps).toEqual(expect.arrayContaining(["Merma (Tienda 2)", "Stock de otras tiendas (Tienda 2)", "Traspasos entre tiendas (Tienda 2)", "Escanear facturas", "Cierre del día", "Informe de cierre (21:30)"]));
    expect(plan.notes.join(" ")).toContain("Lo que vendas en tus balanzas no queda en Huerta");
    expect(plan.notes.join(" ")).not.toContain("Ninguna tienda podrá vender");
  });

  it("says so when it is the last till", () => {
    const plan = planChange([...selling, off("till", 1), off("till", 2)], "till", 3, false, shopName);
    expect(plan.notes).toContain("Ninguna tienda podrá vender en las tablets.");
  });

  it("does not promise what is already off", () => {
    const plan = planChange([...selling, off("waste", 2), off("nightly_report")], "till", 2, false, shopName);
    expect(plan.keeps).not.toContain("Merma (Tienda 2)");
    expect(plan.keeps).not.toContain("Informe de cierre (21:30)");
  });
});

describe("other switches", () => {
  it("warns that simulated sales use made-up weights", () => {
    const plan = planChange(NO_OVERRIDES, "scale_simulator", 1, true, shopName);
    expect(plan.confirm).toBe(true);
    expect(plan.notes.join(" ")).toContain("pesos inventados");
  });

  it("asks nothing for a switch that touches neither tills nor anything else", () => {
    expect(planChange(NO_OVERRIDES, "manual_items", null, false, shopName).confirm).toBe(false);
  });

  it("names what stops with it", () => {
    const plan = planChange(NO_OVERRIDES, "owner_messages", null, false, shopName);
    expect(plan).toMatchObject({ confirm: true, stops: ["Avisos por Telegram o WhatsApp", "Consejo de compra (04:30)", "Informe de cierre (21:30)"] });
  });

  it("switches on what a feature needs, and says so", () => {
    const plan = planChange([off("other_shop_stock", 1), off("transfers", 1)], "transfers", 1, true, shopName);
    expect(plan.changes).toEqual([
      { key: "transfers", shop_id: 1, enabled: true },
      { key: "other_shop_stock", shop_id: 1, enabled: true },
    ]);
    expect(plan).toMatchObject({ confirm: true, alsoOn: ["Stock de otras tiendas (Tienda 1)"] });
  });

  it("explains why the last payment method stays", () => {
    const twoOff = [...selling, off("payment_card", 1), off("payment_bizum", 1)];
    expect(blockedReason(twoOff, "payment_cash", 1)).toContain("al menos una forma de pago");
    expect(blockedReason(twoOff, "payment_cash", 2)).toBeNull();
    expect(blockedReason([...twoOff, off("till", 1)], "payment_cash", 1)).toBeNull();
    expect(blockedReason(NO_OVERRIDES, "sales_sync", null)).toBeNull();
  });
});

describe("search, restore and history", () => {
  it("finds features by name, description or group, accents aside", () => {
    expect(matchesSearch("tomorrow_buying", "mañana")).toBe(true);
    expect(matchesSearch("tomorrow_buying", "manana")).toBe(true);
    expect(matchesSearch("payment_card", "caja tarjeta")).toBe(true);
    expect(matchesSearch("payment_card", "merma")).toBe(false);
    expect(matchesSearch("waste", "")).toBe(true);
  });

  it("lists what restoring the defaults would change", () => {
    expect(defaultDifferences(NO_OVERRIDES, shopName)).toEqual([]);
    expect(defaultDifferences([off("waste", 2), { key: "scale_simulator", shop_id: 1, enabled: true }], shopName)).toEqual([
      "Simulador de balanza (Tienda 1): se apaga",
      "Merma (Tienda 2): se enciende",
    ]);
    // In a demo the simulator's default is on.
    expect(defaultDifferences([{ key: "scale_simulator", shop_id: null, enabled: true, baseline: true }], shopName)).toEqual([]);
  });

  it("warns before restoring turns a till back on", () => {
    const switchedOff = [...selling, off("till", 2)];
    expect(defaultDifferences(switchedOff, shopName)).toEqual(["Caja de la tienda (Tienda 2): se enciende"]);
    expect(restoreWarnings(switchedOff)).toEqual([METROLOGY]);
    expect(restoreWarnings(NO_OVERRIDES)).toEqual([]);
    expect(restoreWarnings([off("waste", 1)])).toEqual([]);
  });

  it("describes who changed what and when", () => {
    expect(describeEntry({ key: "waste", shop_id: 2, new_enabled: false }, shopName)).toBe("Apagó «Merma» en Tienda 2");
    expect(describeEntry({ key: "offers", shop_id: null, new_enabled: null }, shopName)).toBe("Volvió al ajuste inicial de «Ofertas»");
    expect(describeEntry({ key: "gone_feature", shop_id: null, new_enabled: true }, shopName)).toBe("Encendió «gone_feature»");
    expect(describeWhen("2026-12-28T09:05:00.000Z", "2026-12-28")).toBe("hoy 10:05");
    expect(describeWhen("2026-12-27T09:05:00.000Z", "2026-12-28")).toContain("10:05");
    const device = deviceRef("abcdef12-3456-4000-8000-000000000000");
    expect(describeWho({ changed_from: device }, device)).toBe("Encargado, desde este dispositivo");
    expect(describeWho({ changed_from: "99999999" }, device)).toBe("Encargado, desde otro dispositivo (99999999)");
    expect(describeWho({ changed_from: null }, device)).toBe("Encargado");
  });
});
