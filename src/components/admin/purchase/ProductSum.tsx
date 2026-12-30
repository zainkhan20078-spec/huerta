import { keepTogether } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { CRATE_WORDS, formatCount, formatInt, pluralWord } from "@/lib/money";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { CountSums } from "./CountSums";
import { OwnSum } from "./OwnSum";
import { UsualLine } from "./UsualModal";
import { productTerms, shortDate, stockOfShop } from "@/lib/purchase/words";
import { madridToday, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";

/** One product's order worked out line by line, and what its figure cannot see. `title`: its name, where nothing above says it. */
export function ProductSum({ row, view, title, onWrite }: { row: PurchaseRow; view: PurchaseView; title?: { id: string }; onWrite?: (productId: string, crates: number | null) => void }) {
  const order = view.order;
  // The terms explain the calculation: his number stands over them.
  const calculated = row.own ? row.own.calculated : row.crates;
  const shown = calculated === null ? [] : productTerms({ ...row, crates: calculated }, view);
  return (
    <div className="num">
      <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-2">
        <div className="min-w-0">
          {title && (
            <h2 id={title.id} className="text-xl font-bold">
              {row.name}
            </h2>
          )}
          {!order?.writing && (
            <p className="text-sm text-ink-muted">
              {row.usualCrates === null ? "Sin pedido habitual" : `Pedido habitual del ${WEEKDAY_NAMES_ES[weekdayOf(view.day)]}: ${formatCount(row.usualCrates, CRATE_WORDS)}`}
            </p>
          )}
          <p className="text-sm text-ink-muted">Caja de {row.unit === "unit" ? `${formatInt(row.crateSize)} uds` : `${(row.crateSize / 1000).toLocaleString("es-ES", { maximumFractionDigits: 3 })} kg`}</p>
        </div>
        {!order?.writing && (
          <p className="shrink-0 text-right">
            <span className="cartel block text-readout">{formatInt(row.crates)}</span>
            <span className="block text-sm text-ink-muted">{pluralWord(row.crates, CRATE_WORDS)}</span>
          </p>
        )}
      </div>
      {order && <OwnSum row={row} view={view} onWrite={onWrite ?? (() => {})} />}
      {order?.writing && (
        <div className="border-b border-line px-5 py-1">
          <UsualLine row={row} view={view} />
        </div>
      )}
      <table className={cn("w-full border-collapse", shown.length === 0 && "hidden")}>
        <caption className="sr-only">Cómo sale la cifra de {row.name}</caption>
        <tbody>
          {shown.map((term) => (
            <tr key={`${term.sign}${term.label}`} className={cn("align-baseline", term.result && "border-t border-ink")}>
              <th scope="row" className={cn("relative py-1.5 pr-3 pl-10 text-left", term.result ? "font-bold" : "font-normal")}>
                <span aria-hidden className={cn("absolute left-5 w-3 text-center", !term.result && "text-ink-muted")}>
                  {term.sign}
                </span>
                {term.label}
                {term.note && <span className="block text-sm leading-4.5 font-normal text-ink-muted">{keepTogether(term.note)}</span>}
              </th>
              <td className="py-1.5 pr-5 text-right font-semibold whitespace-nowrap">{term.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {row.unit === "unit" && (
        <ul className="flex flex-col gap-1.5 px-5 py-2">
          {[...row.reasons, ...(row.doubt === null ? [] : [row.doubt])].map((line) => (
            <li key={line}>{keepTogether(line)}.</li>
          ))}
        </ul>
      )}
      <CountSums row={row} view={view} />
      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2 border-t border-line px-5 py-3">
        {view.shops.map((shop, i) => (
          <div key={shop.id}>
            <dt className="text-sm text-ink-muted">{shop.name}</dt>
            <dd className={cn("font-bold", row.stockByShop[i] === null && "font-normal text-ink-muted")}>{stockOfShop(row.stockByShop[i], row.unit)}</dd>
            {row.estimate?.counted.filter((c) => c.shopId === shop.id).map((c) => (
              <dd key={c.shopId} className="text-sm text-ink-muted">
                contado el {shortDate(madridToday(new Date(c.countedAt)))}: {stockOfShop(c.grams)}
              </dd>
            ))}
          </div>
        ))}
      </dl>
      {row.warnings.length > 0 && (
        <ul className="flex flex-col gap-1.5 border-t border-line px-5 py-3 text-sm text-warn-ink">
          {row.warnings.map((warning) => (
            <li key={warning}>{keepTogether(warning)}.</li>
          ))}
        </ul>
      )}
    </div>
  );
}
