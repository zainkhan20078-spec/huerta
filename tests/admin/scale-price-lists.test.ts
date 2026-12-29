import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ScalePriceLists } from "@/components/admin/unloading/ScalePriceLists";
import { loadScalePrices } from "@/lib/admin/scale-prices";
import type { ChangedPrice, ScalePriceStatus } from "@/lib/closing/types";
import type { FeatureOverride } from "@/lib/features/resolve";
import { normalizeShops } from "@/lib/shops";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { uuid } from "../support/till-world";

/** "Precios nuevos para las balanzas" on the owner's "Descarga y precios". */

vi.mock("@/lib/supabase/rpc-errors", async (original) => ({ ...(await original<typeof import("@/lib/supabase/rpc-errors")>()), callRpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({}) }));

const shops = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
const NOW = "2026-12-29T08:00:00+01:00";
const row = (n: number, name: string, more: Partial<ChangedPrice> = {}): ChangedPrice => ({
  product_id: uuid(n), name, code: null, price_per_kg: 2.15, unit_price: null, offer_units: null, offer_price: null,
  old_price_per_kg: 1.95, old_unit_price: null, old_offer_units: null, old_offer_price: null, changed_at: "2026-12-29T07:40:00+01:00", since: "2026-12-29T07:40:00+01:00", ...more,
});
const TOMATO = row(1, "Tomate Daniela", { code: "12" });
const status = (more: Partial<ScalePriceStatus[number]> = {}): ScalePriceStatus[number] => ({ shop_id: 3, confirmed_at: "2026-12-28T09:05:00+01:00", prices: [TOMATO], unchecked: 0, overdue: false, ...more });
const render = (statuses: ScalePriceStatus | null) =>
  renderToStaticMarkup(createElement(ScalePriceLists, { statuses, shops, now: NOW, onCopied: () => undefined }))
    .replace(/<[^>]+>/g, "\n")
    .replaceAll("\u00a0", " ")
    .replace(/\n+/g, "\n");

describe("the owner's lists", () => {
  it("says who has not confirmed and lists what they key in, with one key to copy it", () => {
    const page = render([status()]);
    for (const words of ["Precios nuevos para las balanzas", "Las balanzas no cambian solas", "Tienda 3: 1 sin confirmar, desde hoy a las 07:40.", "Copiar la lista", "Código", "Tomate Daniela", "1,95", "2,15", "Precios por kilo."]) {
      expect(page).toContain(words);
    }
  });

  it("is not there when nothing waits and nothing was confirmed today", () => {
    expect(render([])).toBe("");
    expect(render([status({ prices: [] })])).toBe("");
    expect(render([status({ prices: [], confirmed_at: "2026-12-29T07:00:00+01:00" })])).toContain("Tienda 3: confirmado hoy a las 07:00.");
  });

  it("says that it could not be read", () => {
    expect(render(null)).toContain("No se ha podido leer qué tiendas han confirmado.");
  });
});

describe("reading it", () => {
  const off: FeatureOverride = { key: "scale_price_list", shop_id: 3, enabled: false };

  it("asks nothing while the switch is off everywhere, and leaves out a shop that has it off", async () => {
    vi.mocked(callRpc).mockResolvedValue([status({ shop_id: 1 }), status()]);
    const allOff = [1, 2, 3].map((shop_id) => ({ ...off, shop_id }));
    // Pending features are off whatever is stored: then nothing is read either way.
    const read = await loadScalePrices(allOff);
    expect(read).toEqual([]);
    expect(callRpc).not.toHaveBeenCalled();
    expect((await loadScalePrices([off]))!.map((s) => s.shop_id)).not.toContain(3);
  });

  it("is null, not an error, when it fails", async () => {
    vi.mocked(callRpc).mockRejectedValue(new Error("no"));
    expect(await loadScalePrices([])).toBeNull();
  });
});
