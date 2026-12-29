import { ChevronRight } from "lucide-react";
import { crateSplit, deliveryLabel, remainingCrates } from "@/lib/admin/drafts";
import { cn } from "@/lib/cn";
import type { DraftLineDto } from "@/lib/admin/types";
import { formatInt } from "@/lib/money";
import type { Shop } from "@/lib/shops";

/**
 * Already published lines that still have crates on the van. They have their price: they are only
 * listed so the owner knows "Escanear cajas" can still unload them (the crates go into the shop's
 * inventory as soon as they are confirmed).
 */
export function OpenPublishedList({ lines, shops, onPick, onScales = false }: { lines: readonly DraftLineDto[]; shops: readonly Shop[]; onPick?: (invoiceLineId: string) => void; onScales?: boolean }) {
  const pending = lines.reduce((acc, l) => acc + remainingCrates(l), 0);
  const deliveries = new Set(lines.map(deliveryLabel));
  const several = deliveries.size > 1;
  return (
    <section aria-labelledby="open-published" className="max-w-[62rem]">
      <h2 id="open-published" className="text-xl font-bold">
        Cajas por descargar de productos ya publicados
      </h2>
      <p className="num mb-3 text-ink-muted">
        {onScales ? "Ya tienen precio." : "Ya tienen precio en las tiendas."} Descárgalas con «Escanear cajas»: entran al momento en el stock de la tienda.
        {!several && ` ${[...deliveries][0]}.`}
      </p>
      <table className="num w-full border-separate border-spacing-0 rounded-card border border-line bg-surface">
        <caption className="sr-only">Cajas que siguen en la furgoneta</caption>
        <thead>
          <tr className="h-9 text-sm font-semibold text-ink-muted">
            <th scope="col" className="pl-4 text-left font-semibold">
              Producto
            </th>
            {several && (
              <th scope="col" className="px-3 text-left font-semibold max-md:hidden">
                De
              </th>
            )}
            <th scope="col" className="px-3 text-left font-semibold max-sm:hidden">
              Ya en tiendas, cajas
            </th>
            <th scope="col" className="pr-4 pl-3 text-right font-semibold">
              Por descargar
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.invoice_line_id} className={cn("[&>*]:border-t [&>*]:border-line [&>*]:py-1", onPick ? "[&>*]:h-16" : "[&>*]:h-10")}>
              <th scope="row" className="pl-4 text-left font-semibold">
                {onPick ? (
                  <button type="button" onClick={() => onPick(l.invoice_line_id)} className="flex min-h-14 w-full items-center gap-1 text-left font-semibold">
                    {l.product_name}
                    <ChevronRight className="size-5 shrink-0 text-ink-muted" aria-hidden />
                  </button>
                ) : (
                  l.product_name
                )}
              </th>
              {several && <td className="px-3 text-sm text-ink-muted max-md:hidden">{deliveryLabel(l)}</td>}
              <td className="px-3 text-sm text-ink-muted max-sm:hidden">{l.crates_unloaded === 0 ? "–" : crateSplit({ ...l, crates_bought: l.crates_unloaded }, shops)}</td>
              <td className="pr-4 pl-3 text-right font-bold">{formatInt(remainingCrates(l))}</td>
            </tr>
          ))}
          <tr className="[&>*]:h-10 [&>*]:border-t [&>*]:border-ink">
            <th scope="row" className="pl-4 text-left font-bold">
              Total
            </th>
            {several && <td className="max-md:hidden" />}
            <td className="max-sm:hidden" />
            <td className="pr-4 pl-3 text-right font-bold">{formatInt(pending)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
