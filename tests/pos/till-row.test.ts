import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TillProvider, useTill, type Till } from "@/components/pos/till-context";
import type { LiveCatalog } from "@/hooks/useLiveCatalog";
import { asksAboutWaste, countQuestion } from "@/lib/closing/questions";
import { inventoryKey } from "@/lib/pos/catalog";

/** What "¿Seguro?" compares a count and a waste with, as the till hands it to its screens. */

const COLA = "00000000-0000-4000-8000-000000000001";
const waiting = vi.hoisted(() => ({ sales: [] as unknown[], entries: [] as unknown[] }));

vi.mock("@/hooks/useOutbox", () => ({ useOutbox: () => ({ unsent: 0, status: { offline: false }, all: () => waiting.entries }) }));
vi.mock("@/lib/offline/sale-queue", () => ({ getBrowserSaleQueue: () => ({ unsentSales: () => waiting.sales }) }));

function tillWith(units: number): Till {
  let seen: Till | undefined;
  function Look() {
    seen = useTill();
    return null;
  }
  const catalog = { inventory: {}, units: { [inventoryKey(1, COLA)]: units }, notCurrent: {}, closing: null, polledAt: null, applyLedger: () => undefined, refresh: async () => undefined } as unknown as LiveCatalog;
  // eslint-disable-next-line react/no-children-prop -- TillProvider requires it among its props.
  renderToStaticMarkup(createElement(TillProvider, { shopId: 1, shopName: "Tienda 1", products: [], scale: {} as never, catalog, sales: {} as never, serverTime: undefined, children: createElement(Look) }));
  return seen!;
}

describe("a product sold by unit, through the till", () => {
  it("has its stock in units", () => {
    expect(tillWith(40).rowOf(COLA)).toMatchObject({ remaining_units: 40 });
  });

  it("asks nothing about a count that agrees with the record, and asks about one far off it", () => {
    const row = tillWith(40).rowOf(COLA);
    const ask = (amount: number) => countQuestion(amount, { row, caseSize: 6, countedBefore: true, tillOn: true });
    expect(ask(39)).toBeNull();
    expect(ask(2)).not.toBeNull();
  });

  it("judges waste by what there is: two cases of forty units are ordinary, more than there can be is not", () => {
    const row = tillWith(40).rowOf(COLA);
    const ask = (units: number) => asksAboutWaste(units, "units", { row, caseSize: 6 });
    expect(ask(24)).toBe(false);
    expect(ask(44)).toBe(true);
  });

  it("takes off what still waits on this tablet, in units", () => {
    waiting.sales = [{ request: { shop_id: 1, items: [{ product_id: COLA, units_sold: 3 }] } }];
    waiting.entries = [{ state: "pending", event: { shop_id: 1, kind: "waste", payload: { product_id: COLA, units: 2 } } }];
    expect(tillWith(40).rowOf(COLA)).toMatchObject({ remaining_units: 35 });
    waiting.sales = [];
    waiting.entries = [];
  });
});
