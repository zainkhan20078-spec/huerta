import { describe, expect, it } from "vitest";
import { categoryNote } from "@/components/admin/purchase/PurchaseTable";
import { offlineNote } from "@/components/pos/closing/offline-note";
import { causes } from "@/lib/closing/cash-words";
import type { PurchaseView } from "@/lib/purchase/types";
import type { PurchaseGroup } from "@/lib/purchase/view";

describe("what a till says without a network", () => {
  it("asks to keep the screen open only where it cannot be opened again", () => {
    expect(offlineNote(false)).toContain("No cierres esta pantalla");
    expect(offlineNote(true)).not.toContain("No cierres");
  });
});

describe("what else a short drawer can be", () => {
  it("names a scale's total only where the day's money comes from one", () => {
    expect(causes("short", { scale: true, till: false })).toContain("total de la balanza");
    expect(causes("short", { scale: true, till: true })).not.toContain("balanza");
  });
});

describe("what the packaged goods of «Compra» add up to", () => {
  const view = { categoryFiestas: [], today: "2026-12-30" } as unknown as PurchaseView;
  const group = (kept?: string) => ({ category: "Envasados", crates: 4, rows: [{ kept }] }) as unknown as PurchaseGroup;

  it("names the minimum only while every case is there for it", () => {
    expect(categoryNote(group(), view)).toBe("4 cajas, por el mínimo de cada tienda");
    expect(categoryNote(group("Ya no hace falta por el mínimo: Tienda 1 tiene 36 uds"), view)).toBe("4 cajas");
  });
});
