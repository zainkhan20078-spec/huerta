import { ProductTile } from "@/components/product/ProductTile";
import { cn } from "@/lib/cn";
import { COUNT_KEYS, type CountRow as Row } from "@/lib/closing/count-draft";
import { formatKg, formatQuarters } from "./words";

export interface CountRowProps {
  row: Row;
  /** An earlier day: nothing can be counted any more. */
  locked: boolean;
  onTap: (quarters: number) => void;
  onMore: () => void;
}

const KEY =
  "num flex h-16 min-w-0 select-none items-center justify-center rounded-key border font-semibold active:scale-[0.98]";
// Never both on one key: the classes do not override each other.
const PLAIN = "border-line bg-surface text-ink shadow-key disabled:bg-canvas disabled:text-ink-faint disabled:shadow-none";
const CHOSEN = "border-ink bg-ink text-white focus-visible:outline-white";

/** One product and its eight answers, the same answer always in the same column. */
export function CountRow({ row: { product, crate, chosen, note }, locked, onTap, onMore }: CountRowProps) {
  // Nothing is nothing, also typed as kilos.
  const key = chosen === null ? null : chosen.grams === 0 ? 0 : COUNT_KEYS.some((k) => k.quarters === chosen.quarters) ? chosen.quarters : "more";
  const more = key === "more" && chosen !== null ? (chosen.quarters !== null ? formatQuarters(chosen.quarters) : formatKg(chosen.grams ?? 0)) : null;
  return (
    <li aria-label={product.name} className="flex flex-wrap items-center gap-x-3 px-3 py-px max-md:gap-y-2 max-md:py-2">
      <div className="w-14 shrink-0">
        <ProductTile size="thumb" name={product.name} category={product.category_bracket} imageUrl={product.image_url} className="rounded-tag" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-lg leading-5 font-semibold">{product.name}</p>
        <p className="num text-sm leading-4 text-ink-muted">{note ?? (crate === null ? "No sabemos cuánto pesa la caja" : `Caja de unos ${formatKg(crate, true)}`)}</p>
      </div>
      <div role="group" aria-label={`Qué queda de ${product.name}`} className="grid grid-cols-8 gap-1 max-md:w-full max-md:grid-cols-4 max-md:gap-2 md:w-151 xl:w-167">
        {COUNT_KEYS.map(({ quarters, label, spoken }) => (
          <button
            key={quarters}
            type="button"
            aria-label={spoken}
            aria-pressed={key === quarters}
            // Without a crate's weight only "Nada" says how much.
            disabled={locked || (crate === null && quarters !== 0)}
            onClick={() => onTap(quarters)}
            className={cn(KEY, quarters === 0 ? "text-lg" : "text-3xl", key === quarters ? CHOSEN : PLAIN)}
          >
            {label}
          </button>
        ))}
        <button type="button" aria-label={more === null ? "Más u otra cantidad" : `Más: ${more}`} aria-pressed={key === "more"} disabled={locked} onClick={onMore} className={cn(KEY, "px-0.5 leading-tight", more === null ? "text-lg" : chosen?.quarters === null ? "text-base" : "text-2xl", key === "more" ? CHOSEN : PLAIN)}>
          {more ?? "Más"}
        </button>
      </div>
    </li>
  );
}
