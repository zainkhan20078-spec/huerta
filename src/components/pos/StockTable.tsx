"use client";

import { ArrowRightLeft } from "lucide-react";
import type { ReactNode } from "react";
import { PromoBadge } from "@/components/ui/Badge";
import { cn } from "@/lib/cn";
import { crateGramsOrNull } from "@/lib/crates";
import { SHOP_IDS, type Product, type ShopId } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { formatCount, formatCratesCount, formatInt, formatKg, gramsToCrates, UNIT_WORDS } from "@/lib/money";
import { shownStockOf, stockLevel, type InventoryGrams, type InventoryUnits, type NotCurrentStock, type StockLevel } from "@/lib/pos/catalog";
import { casesOf, shownUnitsOf, soldByUnit, unitLevel } from "@/lib/pos/unit-stock";
import { shopName, type Shop } from "@/lib/shops";
import type { ShownStock } from "@/lib/stock";
import { countedDay, countedFigure, countedOut, underOne, type CountedStock } from "./stock-words";

const CRATES = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * One shop's stock of one product: crates or cases (the unit is in the column head), kilos or units
 * under it (`fine`), the transfer arrows beside the crates. Colour is only this shop's ("Agotado" red,
 * "Bajo" amber); another shop with nothing is "–".
 */
function Figures({ fine, level, crates, here, arrows }: { fine: string; level: StockLevel; crates: number | null; here: boolean; arrows?: ReactNode }) {
  if (level === "out") return here ? <span className="font-semibold text-alert-ink">Agotado</span> : <span className="text-ink-muted">–</span>;
  return (
    <span className="flex flex-col items-end">
      <span className="num inline-flex items-center gap-2 text-lg font-bold">
        {here && level === "low" && <span className="text-sm font-semibold text-warn-ink">Bajo</span>}
        {arrows}
        {crates === null ? fine : CRATES.format(crates)}
      </span>
      {" "}
      {crates !== null && <span className="num text-sm whitespace-nowrap text-ink-muted">{fine}</span>}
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
  units,
  notCurrent,
  today,
  shopId,
  shops,
  onRequestTransfer,
  empty,
}: {
  products: readonly Product[];
  inventory: InventoryGrams;
  units: InventoryUnits;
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
  const stockOf = (id: ShopId, p: Product) => (soldByUnit(p) ? shownUnitsOf({ inventory, units, notCurrent }, id, p.id) : shownStockOf({ inventory, units, notCurrent }, id, p.id));
  /** Grams of a crate, or units of a case; null when the stored crate weight is a mistake. */
  const caseOf = (p: Product) => (soldByUnit(p) ? (p.units_per_case ?? null) : crateGramsOrNull(p.default_crate_weight_grams));
  const levelOf = (p: Product, amount: number) => (soldByUnit(p) ? unitLevel(amount, p) : stockLevel(amount, caseOf(p) ?? 0));
  const rows = products.map((p) => {
    const own = stockOf(shopId, p);
    // Short and elsewhere only by what is known: the stock, or what was counted.
    const short = own.kind === "current" ? levelOf(p, own.quantity.amount) !== "ok" : own.kind === "counted" && countedOut(own);
    const elsewhere = SHOP_IDS.some((id) => {
      const stock = stockOf(id, p);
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
        <caption className="sr-only">{products.some(soldByUnit) ? "Stock por tienda: kilos o unidades, y cajas" : "Stock por tienda: kilos y cajas"}</caption>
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
                {soldByUnit(p) && p.units_per_case != null && <span className="num block text-sm font-normal text-ink-muted">Caja de {formatInt(p.units_per_case)}</span>}
                {(p.is_promo || p.offer_units != null) && (
                  <span className="mt-1 block">
                    <PromoBadge />
                  </span>
                )}
              </th>
              {SHOP_IDS.map((id) => {
                const stock = stockOf(id, p);
                // A count of "Nada" with nothing since reads like a shop that ran out.
                const counted = stock.kind === "unknown" || (stock.kind === "counted" && !countedOut(stock));
                const amount = stock.kind === "unknown" ? 0 : stock.quantity.amount;
                const crate = caseOf(p);
                const byUnit = soldByUnit(p);
                const level = levelOf(p, amount);
                const rounded = crate === null ? null : byUnit ? casesOf(amount, crate) : gramsToCrates(amount, crate);
                // 4,880 kg of a 5 kg crate is not "1,0": under one crate never reads as a whole one.
                const crates = rounded === null ? null : amount < crate! ? underOne(rounded) : rounded;
                const fine = byUnit ? formatCount(amount, UNIT_WORDS) : formatKg(amount);
                const here = id === shopId;
                // Where nobody knows, crates can still be asked for: the owner decides.
                const canRequest = transfers && !here && (counted || amount > 0);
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
                            : `${crates === null ? "" : `${CRATES.format(crates)} `}${fine}: ${asking}${crates === null ? "" : `, que tiene ${formatCratesCount(crates)}`}`
                        }
                        className="flex min-h-16 w-full items-center justify-end px-1 text-right transition-transform duration-75 active:scale-[0.98] active:bg-canvas sm:px-2"
                      >
                        {counted ? <NotCurrentFigures stock={stock} today={today} arrows={arrows} /> : <Figures fine={fine} level={level} crates={crates} here={false} arrows={arrows} />}
                      </button>
                    ) : (
                      <div className="flex min-h-16 items-center justify-end px-1 text-right sm:px-2">
                        {counted ? <NotCurrentFigures stock={stock} today={today} /> : <Figures fine={fine} level={level} crates={crates} here={here} />}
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
      {products.some((p) => SHOP_IDS.some((id) => showsNoData(stockOf(id, p)))) && (
        <p className="border-t border-line px-3 py-2 text-sm text-ink-muted">s/d: sin datos. Donde vende la balanza solo se sabe lo contado.</p>
      )}
    </div>
  );
}
