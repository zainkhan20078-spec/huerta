import { ChevronDown } from "lucide-react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Mark } from "@/components/ui/Mark";
import { int, kg, signed, UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { countFigure, type CountLine, type CountListView } from "@/lib/day-close/counts";
import { MoreRows } from "../MoreRows";
import { UndoCount } from "./UndoCount";

/** The four columns from a tablet's width; a phone has the name, what was counted and recorded under it, and the difference. */
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 md:grid-cols-[minmax(0,1fr)_9rem_13rem_9rem]";
const difference = (grams: number | null, byUnit = false) => {
  if (grams === null) return UNKNOWN;
  if (byUnit) return `${grams === 0 ? "0" : signed(grams, int)} uds`;
  return grams === 0 ? "0,000" : signed(grams, kg);
};
/** "9,000 ½ caja", "29 uds" */
const counted = (l: CountLine) => (l.byUnit ? countFigure(l.counted, true) : `${kg(l.counted)}${l.words === null ? "" : ` ${l.words}`}`);
const record = (l: CountLine) => (l.record === null ? UNKNOWN : l.byUnit ? countFigure(l.record, true) : kg(l.record));

function Line({ line, signInHref }: { line: CountLine; signInHref: string }) {
  const grey = line.undone !== null;
  return (
    <details className="group border-t border-line first:border-t-0">
      <summary className={cn(COLUMNS, "num min-h-16 cursor-pointer list-none rounded-card px-4 py-1.5 select-none focus-visible:-outline-offset-4 active:bg-canvas [&::-webkit-details-marker]:hidden", grey && "text-ink-muted")}>
        <span className="min-w-0">
          <span className="block font-semibold">
            {line.product}, {line.shopName}
          </span>
          <span className="flex flex-wrap gap-x-3">
            {line.mark && <Mark text={line.mark.text} warn={line.mark.warn} />}
            {line.first && <span className="text-sm text-ink-muted">Primer recuento</span>}
            {line.undone !== null && <span className="text-sm">{line.undone}</span>}
            {line.unpriced !== null && <span className="text-sm text-ink-muted">Registro {line.unpriced}</span>}
          </span>
          <span className="block text-sm text-ink-muted md:hidden">
            {line.words ?? countFigure(line.counted, line.byUnit === true)}, registro {line.record === null ? UNKNOWN : countFigure(line.record, line.byUnit === true)}
          </span>
        </span>
        <span className="text-right max-md:hidden">{record(line)}</span>
        <span className="text-right max-md:hidden">{counted(line)}</span>
        <span className="flex items-center justify-end gap-1">
          <span className={cn("font-semibold", grey && "line-through")}>{difference(line.difference, line.byUnit)}</span>
          <ChevronDown className="size-5 shrink-0 text-ink-muted group-open:rotate-180" aria-hidden />
        </span>
      </summary>
      <div className="px-4 pb-2">
        <UndoCount line={line} signInHref={signInHref} />
      </div>
    </details>
  );
}

/** "Recuento": what the counts of the day changed, worst first. Each shop's lines add up to the term of its sum. */
export function CountList({ view, signInHref }: { view: CountListView; signInHref: string }) {
  const rows = (lines: readonly CountLine[]) => lines.map((line) => <Line key={line.key} line={line} signInHref={signInHref} />);
  const mixed = [...view.top, ...view.rest, ...view.corrections].some((l) => l.byUnit);
  return (
    <section aria-labelledby="counts-heading">
      <h2 id="counts-heading" className="mb-1 text-xl font-bold">
        Recuento
      </h2>
      <InEnglish className="mb-2">What the shops counted, against the record.</InEnglish>
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        <div aria-hidden className={cn(COLUMNS, "border-b border-line px-4 py-2 text-sm font-semibold text-ink-muted max-md:hidden")}>
          <span>Producto</span>
          {/* With goods by unit in the list the head names no unit: each of their figures says its own. */}
          <span className="text-right">Registro{mixed ? "" : ", kg"}</span>
          <span className="text-right">Contado{mixed ? "" : ", kg"}</span>
          <span className="pr-6 text-right">Diferencia{mixed ? "" : ", kg"}</span>
        </div>
        {view.top.length === 0 && view.rest.length > 0 && <p className="px-4 py-3">Todo dentro de un cuarto de caja, o sin datos para comparar.</p>}
        {rows(view.top)}
        <MoreRows count={view.rest.length}>{rows(view.rest)}</MoreRows>
        {view.corrections.map((c) => (
          <div key={c.key} className={cn(COLUMNS, "num min-h-16 border-t border-line px-4 py-1.5")}>
            <span className="min-w-0 md:col-span-3">
              <span className="block font-semibold">{c.title}</span>
              <span className="block text-sm text-ink-muted">{c.reason}</span>
            </span>
            <span className="pr-6 text-right font-semibold">{c.byUnit ? `${signed(c.grams, int)} uds` : signed(c.grams, kg)}</span>
          </div>
        ))}
      </div>
      <p className="num mt-2 text-sm text-ink-muted">{view.summary} Contar por cajas redondea: hasta ¼ de caja de diferencia es lo normal.</p>
    </section>
  );
}
