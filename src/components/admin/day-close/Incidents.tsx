import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import type { Tone } from "@/components/ui/tones";
import { HIGH_WASTE_MIN, HIGH_WASTE_PERCENT, SOLD_OUT_MAX, type DayCloseProduct, type DayCloseView, type Figures } from "@/lib/day-close/types";
import { CRATE_WORDS, formatCount, formatInt, formatPercent, formatPricePerKg, roundHalfUp } from "@/lib/money";
import { formatQuantity } from "@/lib/quantity";

/** The exceptions of the day, before the table: what to look at first. */

const SHOWN = 5;

interface Item {
  key: string;
  title: string;
  detail: ReactNode;
}

function Group({ title, tone, rule, items }: { title: string; tone: Tone; rule?: string; items: Item[] }) {
  if (items.length === 0) return null;
  const row = (item: Item) => (
    <li key={item.key} className="py-2">
      <p className="font-semibold">{item.title}</p>
      <p className="num text-sm text-ink-muted">{item.detail}</p>
    </li>
  );
  return (
    <Card className="flex flex-col gap-2 p-4">
      <h3 className="flex items-center gap-2 text-lg font-bold">
        {title}
        <Badge tone={tone} shape="pill">
          {formatInt(items.length)}
        </Badge>
      </h3>
      {rule && <p className="text-sm text-ink-muted">{rule}</p>}
      <ul className="flex flex-col divide-y divide-line">{items.slice(0, SHOWN).map(row)}</ul>
      {items.length > SHOWN && (
        <details className="group">
          <summary className="flex min-h-16 cursor-pointer select-none list-none items-center gap-2 font-semibold active:scale-[0.98]">
            <ChevronDown className="size-5 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
            Ver {formatInt(items.length - SHOWN)} más
          </summary>
          <ul className="flex max-h-96 flex-col divide-y divide-line overflow-y-auto">{items.slice(SHOWN).map(row)}</ul>
        </details>
      )}
    </Card>
  );
}

/** Each shop × product in the given shop lists, worst first. */
function pick(
  view: DayCloseView,
  list: (p: DayCloseProduct) => number[],
  weight: (f: Figures) => number,
  detail: (p: DayCloseProduct, shopIndex: number, f: Figures) => ReactNode,
): Item[] {
  return view.products
    .flatMap((p) => list(p).map((i) => ({ p, i, f: p.shops[i] })))
    .sort((a, b) => weight(b.f) - weight(a.f) || a.p.name.localeCompare(b.p.name, "es"))
    .map(({ p, i, f }) => ({ key: `${p.id}-${i}`, title: `${p.name} · ${view.shops[i].name}`, detail: detail(p, i, f) }));
}

export function Incidents({ view }: { view: DayCloseView }) {
  const unpublishedNote = (p: DayCloseProduct, i: number) => {
    const crates = p.unpublishedCrates[i] ?? 0;
    return crates > 0 ? ` · ${formatCount(crates, CRATE_WORDS)} ${crates === 1 ? "descargada" : "descargadas"} sin publicar` : "";
  };

  const text = (p: DayCloseProduct, amount: number) => formatQuantity({ amount, unit: p.unit });
  const negative = pick(view, (p) => p.negative, (f) => -f.closing, (p, i, f) => `Stock ${text(p, f.closing)}${unpublishedNote(p, i)}`);
  const soldOut = pick(view, (p) => p.soldOut, (f) => f.sold, (p, i, f) => `Quedan ${text(p, f.closing)} · vendido ${text(p, f.sold)}${unpublishedNote(p, i)}`);
  const waste = pick(view, (p) => p.highWaste, (f) => f.waste, (p, i, f) => {
    const available = f.opening + f.received + f.transferIn;
    return `Merma ${text(p, f.waste)}${available > 0 ? ` · ${formatPercent(roundHalfUp((f.waste / available) * 100, 1))} de lo que había` : ""}`;
  });
  const unjudged = pick(view, (p) => p.wasteUnjudged, (f) => f.waste, (p, _i, f) => `Merma ${text(p, f.waste)}`);
  const offList: Item[] = [...view.offList]
    .sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name, "es"))
    .map((o) => ({
      key: `${o.productId}-${o.shopIndex}-${o.soldPriceCents}-${o.listPriceCents}`,
      title: `${o.name} · ${view.shops[o.shopIndex].name}`,
      detail: `Cobrado ${formatPricePerKg(o.soldPriceCents / 100)} · lista ${formatPricePerKg(o.listPriceCents / 100)} · ${formatCount(o.lines, { one: "línea", other: "líneas" })}`,
    }));
  const unpublished: Item[] = [...view.unpublished]
    .sort((a, b) => a.name.localeCompare(b.name, "es") || a.shopIndex - b.shopIndex)
    .map((u) => ({ key: `${u.productId}-${u.shopIndex}`, title: `${u.name} · ${view.shops[u.shopIndex].name}`, detail: formatCount(u.crates, CRATE_WORDS) }));

  const total = negative.length + soldOut.length + waste.length + unjudged.length + offList.length + unpublished.length;

  return (
    <section aria-labelledby="incidents-heading" className="flex flex-col gap-3">
      <h2 id="incidents-heading" className="text-xl font-bold">
        Incidencias
      </h2>
      {total === 0 ? (
        <Card className="p-4 text-ink-muted">Sin incidencias: nada en negativo, sin merma alta, sin productos agotados y todo al precio de lista.</Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
          <Group title="Stock negativo" tone="alert" rule="Se ha vendido o movido más de lo que consta que había. Suele faltar publicar una descarga." items={negative} />
          <Group title="Agotados" tone="warn" rule={`Quedan ${SOLD_OUT_MAX.g} g o menos en una tienda que lo vendió este día.`} items={soldOut} />
          <Group
            title="Merma alta"
            tone="warn"
            rule={`Al menos ${HIGH_WASTE_MIN.g} g y más del ${HIGH_WASTE_PERCENT} % de lo que había (inicial, recibido y entradas).`}
            items={waste}
          />
          <Group title="Merma sin valorar" tone="neutral" rule="El stock no se conoce (faltan ventas), así que no se compara con lo que había." items={unjudged} />
          <Group title="Precios distintos a la lista" tone="neutral" items={offList} />
          <Group title="Descargas sin publicar" tone="neutral" rule="Cajas que ya están en la tienda pero no cuentan como stock hasta publicar su precio." items={unpublished} />
        </div>
      )}
    </section>
  );
}
