import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DoubtfulCounts } from "@/components/admin/purchase/CountSums";
import type { PurchaseView } from "@/lib/purchase/types";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/compra", useRouter: () => ({ refresh: () => undefined }), unstable_rethrow: () => undefined }));
vi.mock("@/components/admin/day-close/actions", () => ({ voidCounts: vi.fn() }));

const view = (names: string[]) => ({ today: "2027-03-09", oddCounts: names.map((product) => ({ shop: "Tienda 2", product, productId: product, day: "2027-03-08", words: "han contado 0,000 kg.", ids: ["1"] })) }) as unknown as PurchaseView;
const html = (names: string[]) => renderToStaticMarkup(createElement(DoubtfulCounts, { view: view(names) }));

describe("many counts that cannot be right", () => {
  it("shows two and folds the rest away, so that the list stays in reach on a phone", () => {
    const four = html(["Ajo", "Apio", "Kiwi", "Nuez"]);
    expect(four).toContain("Ver los otros 2");
    expect(four.indexOf("Apio")).toBeLessThan(four.indexOf("<details"));
    expect(four.indexOf("Kiwi")).toBeGreaterThan(four.indexOf("<details"));
    expect(html(["Ajo", "Apio"])).not.toContain("<details");
  });
});
