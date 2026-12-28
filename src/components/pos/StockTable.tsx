"use client";

import { ArrowRightLeft } from "lucide-react";
import { PromoBadge } from "@/components/ui/Badge";
import { TONE_CLASSES } from "@/components/ui/tones";
import { cn } from "@/lib/cn";
import { SHOP_IDS, type Product, type ShopId } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { formatCrates, formatKgNumber, gramsToCrates } from "@/lib/money";
import { stockGrams, stockLevel, type InventoryGrams, type StockLevel } from "@/lib/pos/catalog";
import { shopName, type Shop } from "@/lib/shops";

const LEVEL_NOTE: Record<StockLevel, string> = { ok: "", low: " · Bajo", out: " · Agotado" };

/**
 * Colour by stock level only: low is amber, out is red. Otherwise this shop's cells are a
 * neutral canvas and another shop's cells (requestable) are white. Green is not used here.
 */
function cellColours(level: StockLevel, isCurrent: boolean, requestable: boolean): string {
  if (level === "low") return cn(TONE_CLASSES.warn.bg, TONE_CLASSES.warn.text);
  if (level === "out") return cn(TONE_CLASSES.alert.bg, TONE_CLASSES.alert.text);
  return cn("text-ink", requestable ? "bg-surface" : isCurrent && "bg-canvas");
}

function StockCell({ product, grams, isCurrent, request }: { product: Product; grams: number; isCurrent: boolean; request: { from: string; onTap: () => void } | null }) {
  const level = stockLevel(grams, product.default_crate_weight_grams);
  const crates = formatCrates(gramsToCrates(grams, product.default_crate_weight_grams));
  const inner = (
    <>
      <span className="num text-lg font-bold">{formatKgNumber(grams)} kg</span>
      <span className="num text-sm">
        {crates} cajas{LEVEL_NOTE[level]}
      </span>
    </>
  );
  const base = cn(
    "flex min-h-16 w-full flex-col items-start justify-center rounded-xl px-3 py-1",
    request && "border border-line", // another shop's stock: a bordered button with ⇄
    cellColours(level, isCurrent, request !== null),
  );
  if (!request) return <div className={base}>{inner}</div>;
  return (
    <button
      type="button"
      onClick={request.onTap}
      aria-label={`Pedir traspaso de ${product.name} desde ${request.from}: ${crates} cajas disponibles`}
      className={cn(base, "relative pr-10 text-left active:scale-[0.98] active:bg-canvas")}
    >
      {inner}
      <ArrowRightLeft className="absolute right-3 top-1/2 size-5 -translate-y-1/2 text-primary" aria-hidden />
    </button>
  );
}

/** Live stock of every product in the 3 shops side by side; a tap on another shop's stock asks for a transfer. */
export function StockTable({
  products,
  inventory,
  shopId,
  shops,
  onRequestTransfer,
}: {
  products: readonly Product[];
  inventory: InventoryGrams;
  shopId: ShopId;
  shops: readonly Shop[];
  onRequestTransfer: (product: Product, fromShopId: ShopId) => void;
}) {
  const transfers = useFeature("transfers");
  return (
    // shrink-0: this box sits in StockHub's scrolling column, and overflow-x-auto lets a flex item
    // shrink to nothing (a 2 px strip once the request list below grew). The column scrolls instead.
    <div className="shrink-0 overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="w-full min-w-[40rem] border-collapse">
        <caption className="sr-only">Stock por tienda: kilos y cajas</caption>
        <thead>
          <tr className="border-b border-line text-left">
            <th scope="col" className="px-4 py-3 text-base font-semibold">
              Producto
            </th>
            {SHOP_IDS.map((id) => (
              <th key={id} scope="col" className="px-2 py-3 text-base font-semibold">
                {shopName(shops, id)}
                {id === shopId && <span className="block text-sm font-semibold text-ink-muted">Esta tienda</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.id} className="border-b border-line last:border-b-0">
              <th scope="row" className="px-4 py-2 text-left font-semibold">
                <span className="block">{p.name}</span>
                {p.is_promo && (
                  <span className="mt-1 inline-block">
                    <PromoBadge />
                  </span>
                )}
              </th>
              {SHOP_IDS.map((id) => {
                const grams = stockGrams(inventory, id, p.id);
                const canRequest = transfers && id !== shopId && grams > 0;
                return (
                  <td key={id} className="px-2 py-2 align-middle">
                    <StockCell
                      product={p}
                      grams={grams}
                      isCurrent={id === shopId}
                      request={canRequest ? { from: shopName(shops, id), onTap: () => onRequestTransfer(p, id) } : null}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
          {products.length === 0 && (
            <tr>
              <td colSpan={4} className="px-4 py-8 text-center text-ink-muted">
                No hay productos en esta categoría.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
