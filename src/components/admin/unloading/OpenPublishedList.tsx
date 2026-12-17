import { Truck } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { draftLineSubtitle, remainingCrates } from "@/lib/admin/drafts";
import type { DraftLineDto } from "@/lib/admin/types";
import { formatInt } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { CrateChips } from "./CrateChips";

/**
 * Already published lines that still have crates on the van. Not price cards: they are
 * only listed so the owner knows "Scan Crates" can still unload them (the crates go
 * into the shop's inventory as soon as they are confirmed).
 */
export function OpenPublishedList({ lines, shops }: { lines: readonly DraftLineDto[]; shops: readonly Shop[] }) {
  const pending = lines.reduce((acc, l) => acc + remainingCrates(l), 0);
  return (
    <section aria-labelledby="open-published" className="flex flex-col gap-3">
      <h2 id="open-published" className="flex items-center gap-2 text-xl font-bold">
        <Truck className="size-6 shrink-0 text-primary" aria-hidden />
        Cajas por descargar de productos ya publicados
        <Badge tone="neutral">{formatInt(pending)}</Badge>
      </h2>
      <p className="text-ink-muted">Ya tienen precio en las cajas. Descárgalas con «Scan Crates»: entran al momento en el inventario de la tienda.</p>
      <Card className="flex flex-col divide-y divide-line">
        {lines.map((l) => (
          <article key={l.invoice_line_id} aria-labelledby={`${l.invoice_line_id}-open`} className="flex flex-col gap-2 p-4">
            <div>
              <h3 id={`${l.invoice_line_id}-open`} className="text-lg font-bold">
                {l.product_name}
              </h3>
              <p className="text-sm text-ink-muted">{draftLineSubtitle(l)}</p>
            </div>
            <CrateChips line={l} shops={shops} />
          </article>
        ))}
      </Card>
    </section>
  );
}
