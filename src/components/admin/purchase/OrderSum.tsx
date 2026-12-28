import { SIGN_WORDS, type Sum } from "@/lib/admin/sum";
import { cn } from "@/lib/cn";

/** The order as a sum, on the page itself: slate is for the day's sum. Every figure on one baseline (a 56 px strut). */
export function OrderSum({ sum }: { sum: Sum }) {
  const { terms, result } = sum;
  const cells = [...terms.map((t) => ({ ...t, unit: "", total: false })), { ...result, sign: "=" as const, total: true }];
  return (
    <dl aria-label="El pedido" className="num flex flex-wrap gap-y-2">
      {cells.map((cell) => (
        <div key={cell.label} className={cn(cell.sign !== "" && "pl-10")}>
          <dt className="text-sm font-semibold text-ink-muted">{cell.label}</dt>
          <dd className="relative h-14 text-readout whitespace-nowrap">
            {cell.sign !== "" && (
              <>
                <span aria-hidden className="absolute top-1.5 -left-8 w-6 text-center text-2xl leading-14 text-ink-muted">
                  {cell.sign}
                </span>
                <span className="sr-only">{SIGN_WORDS[cell.sign]}</span>
              </>
            )}
            <span className={cn("cartel", cell.total ? "text-readout" : "text-4xl leading-none")}>{cell.value}</span>
            {cell.unit !== "" && <span className="cartel ml-2 text-xl leading-none text-ink-muted">{cell.unit}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
