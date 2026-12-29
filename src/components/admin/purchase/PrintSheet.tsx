import { int, signed } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { categoryLabel } from "@/lib/day-close/ledger";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import { onDay } from "@/lib/purchase/reasons";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { purchaseGroups } from "@/lib/purchase/view";
import { nowSays, paperOrderSentence } from "@/lib/purchase/order-words";
import { basisSentence, countedSentence, orderSentence } from "@/lib/purchase/words";
import { formatLongDayEs } from "@/lib/time";

/** One A4 page, and nothing of the screen around it. */
const PAPER = "@page{size:A4;margin:11mm}@media print{[data-demo-strip]{display:none}html,body{background:#fff}}";

/** The most lines that fit the page at each spacing: a longer list stands closer, then in three columns. */
const LAYOUTS = [
  { lines: 60, columns: "columns-2 gap-7", row: "py-1" },
  { lines: 80, columns: "columns-2 gap-7", row: "py-px" },
  { lines: Infinity, columns: "columns-3 gap-5", row: "py-px" },
] as const;

/** The order on paper: two columns by category, a box to tick, the change where there is one. */
export function PrintSheet({ view, rows, demo }: { view: PurchaseView; rows: readonly PurchaseRow[]; demo: boolean }) {
  const buy = rows.filter((r) => r.crates > 0);
  const { total, parts } = orderSentence(rows);
  const counted = countedSentence(view);
  const usual = rows.filter((r) => r.crates === 0 && (r.usualCrates ?? 0) > 0).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const groups = purchaseGroups(buy, { list: "all", query: "" });
  // Under a line only that the calculation has moved, or why the change is large.
  const under = (row: PurchaseRow) => (row.own?.marked && row.own.calculated !== null ? nowSays(row.own.calculated) : row.bigChange && row.reason !== "" ? row.reason : null);
  const hasReason = (row: PurchaseRow) => under(row) !== null;
  const head = paperOrderSentence(view);
  const lines = buy.length + buy.filter(hasReason).length + groups.length * 1.5;
  const layout = LAYOUTS.find((l) => lines <= l.lines) ?? LAYOUTS[2];
  return (
    <div className="num hidden text-sm text-black print:block">
      <style>{PAPER}</style>
      <header className="mb-2 border-b border-black pb-2">
        <h1 className="text-xl font-bold">
          Compra, {formatLongDayEs(view.day)} de {view.day.slice(0, 4)}
        </h1>
        <p>
          <strong className="font-bold">{total}</strong> para un día: {parts}. {counted}
        </p>
        {buy.some((r) => r.deltaCrates !== null && r.deltaCrates !== 0) && <p>A la derecha, + y −: cajas de más o de menos que en tu pedido habitual.</p>}
        {head !== null && <p className="font-bold">{head}</p>}
        <p>
          {basisSentence(view, { withDate: true })}
          {demo && " Demo: datos inventados."}
        </p>
      </header>
      <div className={layout.columns}>
        {groups.map((group) => {
          const fiesta = view.categoryFiestas.find((f) => f.category === group.category);
          return (
            <section key={group.category}>
              <h2 className="flex break-after-avoid justify-between gap-2 border-b border-black pt-1.5 pb-0.5 text-sm font-bold">
                <span>
                  {categoryLabel(group.category)}
                  {fiesta && ` (${fiesta.name} ${onDay(fiesta.date, view.today)}: ${fiesta.effect})`}
                </span>
                <span className="shrink-0">{formatCount(group.crates, CRATE_WORDS)}</span>
              </h2>
              <ul>
                {/* On paper a product is looked up by its name. */}
                {[...group.rows]
                  .sort((a, b) => a.name.localeCompare(b.name, "es"))
                  .map((row) => (
                    <li key={row.id} className={cn("grid break-inside-avoid grid-cols-[0.875rem_1.75rem_1fr_2rem] items-start gap-x-1.5 border-b border-edge leading-4", layout.row)}>
                      <span aria-hidden className="mt-0.5 size-3 rounded-[2px] border-[1.5px] border-black" />
                      <span className="cartel text-right text-base leading-4">{int(row.crates)}</span>
                      <span>
                        {row.name}
                        {hasReason(row) && <span className="block">{under(row)}</span>}
                      </span>
                      <span className="text-right font-bold">{row.deltaCrates !== null && row.deltaCrates !== 0 && signed(row.deltaCrates, int)}</span>
                    </li>
                  ))}
              </ul>
            </section>
          );
        })}
      </div>
      {usual.length > 0 && (
        <p className="mt-3 leading-4">
          <strong className="font-bold">Del pedido habitual, esta vez no:</strong> {usual.map((r) => r.name).join(", ")}.
        </p>
      )}
    </div>
  );
}
