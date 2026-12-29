import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { reachSentence } from "@/lib/closing/price-words";
import { FEATURE_GROUPS, FEATURE_KEYS, FEATURES, type FeatureKey } from "@/lib/features/registry";
import { isOn } from "@/lib/features/resolve";

/** "Cerrar tienda" itself is live; its steps are not yet. What is agreed and not finished has no word in the menu, on a tablet or in a message. */

const PENDING: readonly FeatureKey[] = ["scale_sales", "cash_count", "scale_price_list", "shelf_count", "packaged_goods", "buy_order", "buy_budget"];
const WORDS = /Ventas de la balanza|Contar el dinero|Precios nuevos para la balanza|Qué queda\b|Envasados por|Recuento|Tu pedido\b(?! habitual)|[Pp]resupuesto|sale la lista/;

/** Every text a file can show: its source without the comments. */
const code = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const sources = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    return entry.isDirectory() ? sources(full) : /\.tsx?$/.test(entry.name) ? [full] : [];
  });

describe("release 1 says nothing of a later one", () => {
  it("shows the four switches of this release in the menu, and none of a later one", () => {
    expect(FEATURE_KEYS).toEqual(expect.arrayContaining(["product_tax", "purchase_check", "direct_price", "keep_price"]));
    expect(FEATURE_KEYS.filter((key) => PENDING.includes(key))).toEqual([]);
    const menu = [...FEATURE_KEYS.flatMap((key) => [FEATURES[key].name, FEATURES[key].description]), 
      // A group is drawn only when it holds a finished feature.
      ...FEATURE_GROUPS.filter((group) => FEATURE_KEYS.some((key) => FEATURES[key].group === group.id)).map((group) => group.label)];
    expect(menu.filter((text) => WORDS.test(text))).toEqual([]);
  });

  it.each([
    ["the tablet", ["src/app/pos", "src/components/pos"]],
    ["the messages", ["src/lib/bot", "src/lib/reports", "src/lib/notifications", "src/lib/purchase"]],
    ["the owner's screens", ["src/app/admin", "src/components/admin", "src/app/page.tsx"]],
  ])("has no word of them in %s", (_, places) => {
    const files = places.flatMap((place) => (/\.tsx?$/.test(place) ? [place] : sources(place)));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => WORDS.test(code(file)))).toEqual([]);
  });

  it("promises no list for the scales when a price goes out, whatever is stored", () => {
    const stored = [{ key: "scale_price_list", shop_id: 3, enabled: true }];
    expect(reachSentence([{ id: 3, till: false }], "Sale", isOn(stored, "scale_price_list"))).not.toMatch(WORDS);
  });
});
