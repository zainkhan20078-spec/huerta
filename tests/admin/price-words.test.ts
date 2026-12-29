import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { UnloadingWorkspace } from "@/components/admin/unloading/UnloadingWorkspace";
import { bigChangeSentence, bigPriceChanges, reachSentence } from "@/lib/closing/price-words";
import { FeaturesProvider } from "@/lib/features/client";
import { normalizeShops } from "@/lib/shops";

/** CDN.md, N: where one price goes and when its size is said (N3, N6). */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/app/admin/unloading/actions", () => ({ confirmUnloading: vi.fn(), undoUnloading: vi.fn(), createManualItem: vi.fn(), publishDrafts: vi.fn(), closeLeftovers: vi.fn(), changePrice: vi.fn() }));

describe("a big change", () => {
  it("is 30 % or more in exact cents, up or down", () => {
    const change = (to: number) => bigPriceChanges([{ name: "x", from: 2.39, to }]).length;
    expect([change(3.11), change(3.1), change(1.67), change(1.68)]).toEqual([1, 0, 1, 0]);
    expect(bigChangeSentence({ name: "Tomate", from: 23.9, to: 2.39 })).toBe("Cambia un 30 % o más: de 23,90 a 2,39 €/kg (−90 %).");
  });
});

describe("where a price goes", () => {
  const shops = (...till: boolean[]) => till.map((on, i) => ({ id: i + 1, till: on }));

  it("never says that a scale changes", () => {
    expect(reachSentence(shops(true, true, true))).toBe("Sale al momento en las 3 tiendas.");
    expect(reachSentence(shops(true, true, false))).toBe("Sale al momento en las tablets de las tiendas 1 y 2. La Tienda 3 cobra en su balanza: la balanza no cambia sola.");
    expect(reachSentence(shops(false, false, false))).toBe("Las 3 tiendas cobran en su balanza: las balanzas no cambian solas.");
  });
});

describe("the key", () => {
  const page = (enabled: boolean) =>
    renderToStaticMarkup(
      // eslint-disable-next-line react/no-children-prop -- this file has no JSX
      createElement(FeaturesProvider, {
        overrides: [{ key: "direct_price", shop_id: null, enabled }],
        children: createElement(UnloadingWorkspace, { drafts: [], openPublished: [], products: [], cleared: [], cratesEverScanned: true, shops: normalizeShops([]) }),
      }),
    );

  it("goes with its switch", () => {
    expect(page(true)).toContain("Cambiar un precio");
    expect(page(false)).not.toContain("Cambiar un precio");
  });
});
