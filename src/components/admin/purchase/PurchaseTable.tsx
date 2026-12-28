"use client";

import { ChevronDown, ChevronRight, Download, Search, TriangleAlert } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { TextField } from "@/components/ui/TextField";
import { Toggle } from "@/components/ui/Toggle";
import { downloadTextFile } from "@/lib/client/download";
import { cn } from "@/lib/cn";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import { CRATE_WORDS, formatCount, formatInt, formatPercent } from "@/lib/money";
import { purchaseCsv, purchaseFileName } from "@/lib/purchase/csv";
import { SOURCE_LABELS, type PurchaseRow, type PurchaseView } from "@/lib/purchase/types";
import { filterPurchase, PURCHASE_SORTS, sortPurchase, type PurchaseSort } from "@/lib/purchase/view";
import { formatQuantity, formatQuantityNumber } from "@/lib/quantity";
import { weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";

/**
 * One row per product: what to buy, against the usual order, the stock and the 7-day
 * average, and why. A row opens into the arithmetic. Phones get one card per product.
 */

const signed = (n: number) => (n > 0 ? `+${formatInt(n)}` : formatInt(n));
const quantity = (row: PurchaseRow, amount: number) => formatQuantity({ amount, unit: row.unit });
const bare = (row: PurchaseRow, amount: number) => formatQuantityNumber({ amount, unit: row.unit });
const factor = (n: number) => n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Current stock, "s/d" when unknown, "†" when some shops' stock is not. */
const stockText = (row: PurchaseRow, format: (row: PurchaseRow, amount: number) => string) =>
  row.stockShown === "unknown" ? "s/d" : `${format(row, row.knownStock)}${row.stockShown === "partial" ? " †" : ""}`;

function Difference({ row }: { row: PurchaseRow }) {
  if (row.deltaCrates === null) return <span className="text-ink-muted">sin pedido habitual</span>;
  if (row.deltaCrates === 0) return <span className="text-ink-muted">igual</span>;
  return <span className={cn("font-bold", row.alert === "action" && "text-warn-ink")}>{signed(row.deltaCrates)}</span>;
}

function Warnings({ row }: { row: PurchaseRow }) {
  return (
    <>
      {row.warnings.map((w) => (
        <span key={w} className="flex items-start gap-1 text-warn-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {w}
        </span>
      ))}
    </>
  );
}

/** average × weekday × fiesta, + 10 %, − stock, up to whole crates. */
function Arithmetic({ row, view }: { row: PurchaseRow; view: PurchaseView }) {
  const lines: Array<[string, string]> = [
    [view.adjusted ? "Ventas de 7 días, ajustadas a los días que abre cada tienda" : "Vendido en los 7 días anteriores", quantity(row, row.sold)],
    [`Entre ${formatCount(row.openDays, { one: "día abierto", other: "días abiertos" })}: media diaria`, quantity(row, row.average)],
    [`× ${WEEKDAY_NAMES_ES[weekdayOf(view.day)]}`, factor(row.weekdayFactor)],
    [row.fiestaName ? `× ${row.fiestaName}` : "× sin fiesta cerca", factor(row.fiestaMultiplier)],
    ["Previsión del día", quantity(row, row.expected)],
    [`Con ${formatPercent(Math.round((row.safetyBuffer - 1) * 100))} de margen`, quantity(row, row.buffered)],
    [
      row.stockShown !== "full" ? "− Stock registrado (puede no ser real)" : view.closedThatDay.length > 0 ? "− Stock de las tiendas que abren" : "− Stock de las tiendas",
      quantity(row, row.stock),
    ],
    ["Falta", quantity(row, row.needed)],
    [`En cajas de ${quantity(row, row.crateSize)}, hacia arriba`, formatCount(row.crates, CRATE_WORDS)],
  ];
  return (
    <div className="flex flex-col gap-2">
      <dl className="num flex max-w-md flex-col text-base">
        {lines.map(([label, value], i) => (
          <div key={label} className={cn("flex justify-between gap-4 py-0.5", i === lines.length - 1 && "border-t border-field font-bold")}>
            <dt className="text-ink-muted">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-ink-muted">Según: {SOURCE_LABELS[row.source].toLowerCase()}.</p>
      <p className="num text-sm text-ink-muted">
        Stock ahora: {view.shops.map((s, i) => `${s.name} ${row.stockByShop[i] === null ? "s/d" : quantity(row, row.stockByShop[i])}`).join(" · ")}.
        El cálculo es exacto; las cifras de en medio van redondeadas al gramo.
      </p>
    </div>
  );
}

const CELL = "border-b border-line px-3 py-2 text-right whitespace-nowrap";
const HEAD = "sticky top-0 z-10 border-b border-line bg-surface px-3 py-3 text-right text-sm font-semibold text-ink-muted whitespace-nowrap";

function TableRows({ row, view, open, onToggle }: { row: PurchaseRow; view: PurchaseView; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr>
        <th scope="row" className="sticky left-0 z-[5] border-b border-line bg-surface p-0 text-left font-normal">
          <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-16 w-full items-center gap-2 px-3 py-1 text-left active:bg-canvas">
            {open ? <ChevronDown className="size-4 shrink-0 text-ink-muted" aria-hidden /> : <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden />}
            <span className="flex max-w-48 min-w-32 flex-col">
              <span className="font-semibold">{row.name}</span>
              <span className="text-sm text-ink-muted">{row.category}</span>
            </span>
          </button>
        </th>
        <td className={cn(CELL, "num text-xl font-bold")}>{formatInt(row.crates)}</td>
        <td className={cn(CELL, "num")}>{bare(row, row.needed)}</td>
        <td className={cn(CELL, "num")}>{row.usualCrates === null ? "–" : formatInt(row.usualCrates)}</td>
        <td className={cn(CELL, "num")}>
          <Difference row={row} />
        </td>
        <td className={cn(CELL, "num")}>{stockText(row, bare)}</td>
        <td className={cn(CELL, "num")}>{bare(row, row.average)}</td>
        <td className="min-w-48 border-b border-line px-3 py-2 text-left">
          <span className="flex flex-col text-sm">
            <span>{row.reasons.join(" · ")}</span>
            <Warnings row={row} />
          </span>
        </td>
      </tr>
      {open && (
        <tr className="bg-canvas">
          <td colSpan={8} className="border-b border-line px-6 py-3">
            <div className="sticky left-6 w-fit">
              <Arithmetic row={row} view={view} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function PhoneCard({ row, view, open, onToggle }: { row: PurchaseRow; view: PurchaseView; open: boolean; onToggle: () => void }) {
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-16 w-full items-start gap-3 px-4 py-3 text-left active:bg-canvas">
        <span className="min-w-0 grow">
          <span className="block font-semibold">{row.name}</span>
          <span className="num block text-sm text-ink-muted">
            Stock {stockText(row, quantity)} · media {quantity(row, row.average)}/día
          </span>
          <span className="block text-sm">{row.reasons.join(" · ")}</span>
          <span className="flex flex-col text-sm">
            <Warnings row={row} />
          </span>
        </span>
        {/* Narrow: the product's text needs the width of a phone. */}
        <span className="flex max-w-24 shrink-0 flex-col items-end text-right">
          <span className="num text-2xl font-bold">{formatInt(row.crates)}</span>
          <span className="text-sm text-ink-muted">{row.crates === 1 ? "caja" : "cajas"}</span>
          <span className="num text-sm">
            <Difference row={row} />
          </span>
        </span>
      </button>
      {open && (
        <div className="bg-canvas px-4 py-3">
          <Arithmetic row={row} view={view} />
        </div>
      )}
    </li>
  );
}

export function PurchaseTable({ view }: { view: PurchaseView }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<PurchaseSort>("change");
  const [onlyToBuy, setOnlyToBuy] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const needle = useDeferredValue(query);

  const rows = sortPurchase(filterPurchase(view.rows, { query: needle, category, onlyToBuy }), sort);
  const crates = rows.reduce((acc, r) => acc + r.crates, 0);
  const filtered = rows.length !== view.rows.length;
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section aria-labelledby="list-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="list-heading" className="text-xl font-bold">
          Por producto
        </h2>
        <Button
          icon={<Download className="size-5" aria-hidden />}
          disabled={rows.length === 0}
          onClick={() => downloadTextFile(purchaseFileName(view.day, filtered), purchaseCsv(rows, { adjusted: view.adjusted }))}
        >
          Descargar CSV
        </Button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          id="purchase-search"
          label="Buscar producto"
          type="search"
          value={query}
          onValueChange={setQuery}
          leading={<Search className="size-5" aria-hidden />}
          className="grow basis-56"
        />
        <Toggle checked={onlyToBuy} onChange={setOnlyToBuy} label="Solo lo que hay que comprar" tone="primary" />
      </div>
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          label="Categoría"
          value={category}
          onChange={setCategory}
          options={[{ value: "all", label: "Todas" }, ...CATEGORY_BRACKETS.map((c) => ({ value: c as string, label: c }))]}
        />
      </div>
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl label="Ordenar por" value={sort} onChange={setSort} options={PURCHASE_SORTS} />
      </div>
      <p role="status" className="num text-sm text-ink-muted">
        {formatCount(rows.length, { one: "producto", other: "productos" })} · {formatCount(crates, CRATE_WORDS)} en total
        {view.skipped > 0 && ` · ${formatInt(view.skipped)} sin ventas en 7 días ni pedido habitual no aparecen`}
      </p>

      {rows.length === 0 ? (
        <Card className="p-4 text-ink-muted">Ningún producto con estos filtros.</Card>
      ) : (
        <>
          <div className="hidden max-h-[75dvh] overflow-auto rounded-card border border-line bg-surface md:block">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <caption className="sr-only">Compra recomendada por producto, en cajas y kilos</caption>
              <thead>
                <tr>
                  <th scope="col" className={cn(HEAD, "left-0 z-20 text-left")}>
                    Producto
                  </th>
                  <th scope="col" className={HEAD}>
                    Cajas
                  </th>
                  <th scope="col" className={HEAD}>
                    Falta (kg)
                  </th>
                  <th scope="col" className={HEAD}>
                    Habitual
                  </th>
                  <th scope="col" className={HEAD}>
                    Diferencia
                  </th>
                  <th scope="col" className={HEAD}>
                    Stock (kg)
                  </th>
                  <th scope="col" className={HEAD}>
                    Media (kg)
                  </th>
                  <th scope="col" className={cn(HEAD, "text-left")}>
                    Motivo
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <TableRows key={r.id} row={r} view={view} open={open.has(r.id)} onToggle={() => toggle(r.id)} />
                ))}
              </tbody>
            </table>
          </div>
          <Card className="md:hidden">
            <ul aria-label="Compra por producto" className="flex flex-col divide-y divide-line">
              {rows.map((r) => (
                <PhoneCard key={r.id} row={r} view={view} open={open.has(r.id)} onToggle={() => toggle(r.id)} />
              ))}
            </ul>
          </Card>
        </>
      )}
    </section>
  );
}
