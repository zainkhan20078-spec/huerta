"use client";

import { ArrowRightLeft } from "lucide-react";
import type { ReactNode } from "react";
import { PromoBadge } from "@/components/ui/Badge";
import { cn } from "@/lib/cn";
import { crateGramsOrNull } from "@/lib/crates";
import { SHOP_IDS, type Product, type ShopId } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { formatCratesCount, formatKg, gramsToCrates } from "@/lib/money";
import { shownStockOf, stockLevel, type InventoryGrams, type NotCurrentStock, type StockLevel } from "@/lib/pos/catalog";
import { shopName, type Shop } from "@/lib/shops";
import type { ShownStock } from "@/lib/stock";
import { countedDay, countedFigure, countedOut, type CountedStock } from "./stock-words";

const CRATES = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * One shop's stock of one product: crates (the unit is in the column head), kilos under it,
 * the transfer arrows beside the crates. Colour is only this shop's ("Agotado" red, "Bajo"
 * amber); another shop with nothing is "–".
 */
function Figures({ grams, level, crates, here, arrows }: { grams: number; level: StockLevel; crates: number | null; here: boolean; arrows?: ReactNode }) {
  if (level === "out") return here ? <span className="font-semibold text-alert-ink">Agotado</span> : <span className="text-ink-muted">–</span>;
  return (
    <span className="flex flex-col items-end">
      <span className="num inline-flex items-center gap-2 text-lg font-bold">
        {here && level === "low" && <span className="text-sm font-semibold text-warn-ink">Bajo</span>}
        {arrows}
        {crates === null ? formatKg(grams) : CRATES.format(crates)}
      </span>
      {" "}
      {crates !== null && <span className="num text-sm whitespace-nowrap text-ink-muted">{formatKg(grams)}</span>}
    </span>
  );
}

/** A count in the column "en cajas": "½" and when. `text`: the same, for the key read aloud. */
function countedCell(stock: CountedStock, today: string): { figure: string; prefix: string; when: string; text: string } {
  const gone = stock.quantity.amount <= 0;
  const figure = gone ? "s/d" : countedFigure(stock).replace(/ cajas?$/, "");
  // "contado" is left out on a phone, where the column is narrow.
  const prefix = gone || stock.arrivedSince ? "" : countedDay(stock.at, today).includes("/") ? "contado el " : "contado ";
  const day = countedDay(stock.at, today);
  const when = gone ? "ha llegado más" : stock.arrivedSince ? `${day}, y ha llegado más` : day;
  return { figure, prefix, when, text: `${figure} ${prefix}${when}` };
}

/** Stock that is not current: the last count and its day, or "s/d". Never "Bajo", never the record. */
function NotCurrentFigures({ stock, today, arrows }: { stock: ShownStock; today: string; arrows?: ReactNode }) {
  const cell = stock.kind === "counted" ? countedCell(stock, today) : null;
  return (
    <span className="flex flex-col items-end">
      <span className="num inline-flex items-center gap-2 text-lg font-bold">
        {arrows}
        {cell?.figure ?? "s/d"}
      </span>
      {cell && (
        <span className="num text-sm text-ink-muted">
          {cell.prefix && <span className="max-sm:hidden">{cell.prefix}</span>}
          {cell.when}
        </span>
      )}
    </span>
  );
}

function showsNoData(stock: ShownStock): boolean {
  return stock.kind === "unknown" || (stock.kind === "counted" && stock.arrivedSince && stock.quantity.amount <= 0);
}

/**
 * Live stock of every product in the 3 shops side by side; a tap on another shop's stock asks
 * for a transfer. The products this shop is short of and another has come first, with the
 * arrows in green.
 */
export function StockTable({
  products,
  inventory,
  notCurrent,
  today,
  shopId,
  shops,
  onRequestTransfer,
  empty,
}: {
  products: readonly Product[];
  inventory: InventoryGrams;
  notCurrent: NotCurrentStock;
  /** The shop's day, for "ayer" (till clock). */
  today: string;
  shopId: ShopId;
  shops: readonly Shop[];
  onRequestTransfer: (product: Product, fromShopId: ShopId) => void;
  /** What to say when there is nothing to list. */
  empty: string;
}) {
  const transfers = useFeature("transfers");
  const stockOf = (id: ShopId, productId: string) => shownStockOf({ inventory, notCurrent }, id, productId);
  const rows = products.map((p) => {
    const own = stockOf(shopId, p.id);
    // Short and elsewhere only by what is known: the stock, or what was counted.
    const short = own.kind === "current" ? stockLevel(own.quantity.amount, crateGramsOrNull(p.default_crate_weight_grams) ?? 0) !== "ok" : own.kind === "counted" && countedOut(own);
    const elsewhere = SHOP_IDS.some((id) => {
      const stock = stockOf(id, p.id);
      return id !== shopId && stock.kind !== "unknown" && stock.quantity.amount > 0;
    });
    return { p, short, ask: transfers && short && elsewhere };
  });
  // The sort keeps the order by name within both groups.
  const ordered = [...rows].sort((a, b) => Number(b.ask) - Number(a.ask));

  return (
    // shrink-0: this box sits in StockHub's scrolling column, which scrolls instead.
    <div className="w-full max-w-[62rem] shrink-0 rounded-card border border-line bg-surface">
      <table className="w-full table-fixed border-collapse">
        <caption className="sr-only">Stock por tienda: kilos y cajas</caption>
        <colgroup>
          <col />
          {SHOP_IDS.map((id) => (
            <col key={id} className="w-20 sm:w-36" />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className="px-3 py-2 text-left text-sm font-semibold text-ink-muted">
              Producto, en cajas
            </th>
            {SHOP_IDS.map((id) => (
              <th key={id} scope="col" className={cn("px-1 py-2 text-right text-sm font-semibold sm:px-2", id === shopId ? "text-ink" : "text-ink-muted")}>
                {shopName(shops, id)}
                {id === shopId && <span className="sr-only"> (esta tienda)</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ordered.map(({ p, short, ask }) => (
            <tr key={p.id} className="border-b border-line last:border-b-0">
              <th scope="row" className="px-3 py-1 text-left font-semibold hyphens-auto wrap-break-word">
                {p.name}
                {p.is_promo && (
                  <span className="mt-1 block">
                    <PromoBadge />
                  </span>
                )}
              </th>
              {SHOP_IDS.map((id) => {
                const stock = stockOf(id, p.id);
                // A count of "Nada" with nothing since reads like a shop that ran out.
                const counted = stock.kind === "unknown" || (stock.kind === "counted" && !countedOut(stock));
                const grams = stock.kind === "unknown" ? 0 : stock.quantity.amount;
                const crate = crateGramsOrNull(p.default_crate_weight_grams);
                const level = stockLevel(grams, crate ?? 0);
                const crates = crate === null ? null : gramsToCrates(grams, crate);
                const here = id === shopId;
                // Where nobody knows, crates can still be asked for: the owner decides.
                const canRequest = transfers && !here && (counted || grams > 0);
                const arrows = <ArrowRightLeft className={cn("size-5 shrink-0 max-sm:size-4", ask && short ? "text-primary" : "text-ink-faint")} aria-hidden />;
                const asking = `pedir traspaso de ${p.name} desde ${shopName(shops, id)}`;
                return (
                  <td key={id} className={cn("p-0 align-middle", here && "bg-canvas")}>
                    {canRequest ? (
                      <button
                        type="button"
                        onClick={() => onRequestTransfer(p, id)}
                        // The two figures first, as the key shows them (WCAG 2.5.3), then what it does.
                        aria-label={
                          counted
                            ? stock.kind === "counted"
                              ? `${countedCell(stock, today).text}: ${asking}`
                              : `s/d: ${asking}, sin datos de stock`
                            : `${crates === null ? "" : `${CRATES.format(crates)} `}${formatKg(grams)}: ${asking}${crates === null ? "" : `, que tiene ${formatCratesCount(crates)}`}`
                        }
                        className="flex min-h-16 w-full items-center justify-end px-1 text-right transition-transform duration-75 active:scale-[0.98] active:bg-canvas sm:px-2"
                      >
                        {counted ? <NotCurrentFigures stock={stock} today={today} arrows={arrows} /> : <Figures grams={grams} level={level} crates={crates} here={false} arrows={arrows} />}
                      </button>
                    ) : (
                      <div className="flex min-h-16 items-center justify-end px-1 text-right sm:px-2">
                        {counted ? <NotCurrentFigures stock={stock} today={today} /> : <Figures grams={grams} level={level} crates={crates} here={here} />}
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
          {products.length === 0 && (
            <tr>
              <td colSpan={4} className="px-3 py-4 text-ink-muted">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {products.some((p) => SHOP_IDS.some((id) => showsNoData(stockOf(id, p.id)))) && (
        <p className="border-t border-line px-3 py-2 text-sm text-ink-muted">s/d: sin datos. Donde vende la balanza solo se sabe lo contado.</p>
      )}
    </div>
  );
}
