import { ProductTile } from "@/components/product/ProductTile";
import { cn } from "@/lib/cn";
import type { Product } from "@/lib/contracts";
import { formatCount, formatInt, UNIT_WORDS } from "@/lib/money";

export type UnitField = "cases" | "loose";

export const UNIT_FIELD_WORDS: Record<UnitField, string> = { cases: "Cajas", loose: "Sueltas" };

export interface UnitCountRowProps {
  product: Product;
  /** As typed; "" = nobody has. */
  cases: string;
  loose: string;
  /** null = not counted. */
  total: number | null;
  active?: UnitField | null;
  locked?: boolean;
  /** "Contado a las 20:47", "A las 17:30: 29 uds. Cuenta otra vez." */
  note?: string | null;
  onPick: (field: UnitField) => void;
  /** "Nada" on the row itself, where there is no pad beside the list. */
  onNone?: () => void;
}

const FIGURE = "flex h-16 w-20 shrink-0 select-none flex-col items-center justify-center rounded-key border leading-none active:scale-[0.98]";

/** A product by the case: cases, loose units and what they come to. The total is always there. */
export function UnitCountRow({ product, cases, loose, total, active = null, locked = false, note, onPick, onNone }: UnitCountRowProps) {
  const perCase = product.units_per_case ?? 1;
  const figure = (field: UnitField, value: string) => (
    <button
      type="button"
      disabled={locked}
      aria-pressed={active === field}
      aria-label={`${UNIT_FIELD_WORDS[field]} de ${product.name}: ${value === "" ? "sin contar" : value}`}
      onClick={() => onPick(field)}
      className={cn(FIGURE, active === field ? "border-ink bg-ink text-white focus-visible:outline-white" : "border-line bg-surface text-ink shadow-key disabled:bg-canvas disabled:shadow-none")}
    >
      <span className={cn("text-sm font-semibold", active !== field && "text-ink-muted")}>{UNIT_FIELD_WORDS[field]}</span>
      <span className="num mt-1 text-2xl font-bold">{value === "" ? "–" : formatInt(Number(value))}</span>
    </button>
  );
  return (
    <li
      aria-label={product.name}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2"
      // The row being typed stays in sight above the phone's pad.
      ref={(element) => {
        if (active) element?.scrollIntoView({ block: "nearest" });
      }}
    >
      <div className="flex min-w-48 flex-1 items-center gap-3">
        <div className="w-14 shrink-0">
          <ProductTile size="thumb" name={product.name} category={product.category_bracket} imageUrl={product.image_url} className="rounded-tag" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-lg leading-5 font-semibold hyphens-auto wrap-break-word">{product.name}</p>
          <p className="num text-sm leading-4 text-ink-muted">{note ?? `Caja de ${formatInt(perCase)}`}</p>
        </div>
      </div>
      <div className="ml-auto flex items-center gap-2">
        {perCase > 1 && figure("cases", cases)}
        {figure("loose", loose)}
        {onNone && (
          <button type="button" disabled={locked} aria-label={`Nada de ${product.name}`} aria-pressed={total === 0} onClick={onNone} className={cn(FIGURE, "text-lg font-semibold", total === 0 ? "border-ink bg-ink text-white" : "border-line bg-surface text-ink shadow-key disabled:bg-canvas disabled:shadow-none")}>
            Nada
          </button>
        )}
        <p className={cn("num w-22 shrink-0 text-right", total === null ? "text-ink-muted" : "text-lg font-bold")}>{total === null ? "sin contar" : formatCount(total, UNIT_WORDS)}</p>
      </div>
    </li>
  );
}
