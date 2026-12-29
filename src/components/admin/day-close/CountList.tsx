import { ChevronDown } from "lucide-react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Mark } from "@/components/ui/Mark";
import { kg, signed, UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import type { CountLine, CountListView } from "@/lib/day-close/counts";
import { MoreRows } from "../MoreRows";
import { UndoCount } from "./UndoCount";

/** The four columns from a tablet's width; a phone has the name, what was counted and recorded under it, and the difference. */
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 md:grid-cols-[minmax(0,1fr)_9rem_13rem_9rem]";
const difference = (grams: number | null) => (grams === null ? UNKNOWN : grams === 0 ? "0,000" : signed(grams, kg));
/** "9,000 ½ caja" */
const counted = (l: CountLine) => `${kg(l.counted)}${l.words === null ? "" : ` ${l.words}`}`;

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
            {line.words ?? `${kg(line.counted)} kg`}, registro {line.record === null ? UNKNOWN : `${kg(line.record)} kg`}
          </span>
        </span>
        <span className="text-right max-md:hidden">{line.record === null ? UNKNOWN : kg(line.record)}</span>
        <span className="text-right max-md:hidden">{counted(line)}</span>
        <span className="flex items-center justify-end gap-1">
          <span className={cn("font-semibold", grey && "line-through")}>{difference(line.difference)}</span>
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
  return (
    <section aria-labelledby="counts-heading">
      <h2 id="counts-heading" className="mb-1 text-xl font-bold">
        Recuento
      </h2>
      <InEnglish className="mb-2">What the shops counted, against the record.</InEnglish>
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        <div aria-hidden className={cn(COLUMNS, "border-b border-line px-4 py-2 text-sm font-semibold text-ink-muted max-md:hidden")}>
          <span>Producto</span>
          <span className="text-right">Registro, kg</span>
          <span className="text-right">Contado, kg</span>
          <span className="pr-6 text-right">Diferencia, kg</span>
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
            <span className="pr-6 text-right font-semibold">{signed(c.grams, kg)}</span>
          </div>
        ))}
      </div>
      <p className="num mt-2 text-sm text-ink-muted">{view.summary} Contar por cajas redondea: hasta ¼ de caja de diferencia es lo normal.</p>
    </section>
  );
}
