"use client";

import { ArrowDownNarrowWide, ArrowUpNarrowWide, Check, ChevronDown, ChevronRight, Download, Search, TriangleAlert } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { IconButton } from "@/components/ui/IconButton";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { TextField } from "@/components/ui/TextField";
import { Toggle } from "@/components/ui/Toggle";
import { downloadTextFile } from "@/lib/client/download";
import { cn } from "@/lib/cn";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import { dayCloseCsv, dayCloseFileName } from "@/lib/day-close/csv";
import type { DayCloseProduct, DayCloseView, Figures, Source } from "@/lib/day-close/types";
import {
  figuresOf,
  filterProducts,
  isFiltered,
  knownOf,
  knownOfRows,
  NO_FILTER,
  sortProducts,
  tableTotals,
  type Scope,
  type Known,
  type Shown,
  type SortDirection,
  type SortKey,
  type TableFilter,
  type TableTotals,
} from "@/lib/day-close/view";
import { CRATE_WORDS, formatCount, formatEur, formatInt } from "@/lib/money";
import { formatQuantity, formatQuantityNumber, unitLabel, type Unit } from "@/lib/quantity";

/**
 * One row per product with movement or stock: the day's equation (inicial + recibido +
 * entra − sale − vendido − merma = final) and its money, for all shops or one. A row
 * opens into one row per shop. Phones get one card per product.
 */

const SORTS: ReadonlyArray<{ value: SortKey; label: string; direction: SortDirection }> = [
  { value: "revenue", label: "Ventas €", direction: "desc" },
  { value: "sold", label: "Kilos", direction: "desc" },
  { value: "margin", label: "Margen", direction: "desc" },
  { value: "waste", label: "Merma", direction: "desc" },
  { value: "closing", label: "Stock", direction: "asc" },
  { value: "name", label: "Nombre", direction: "asc" },
];

/** One column of the day's equation, with the sign it has in it. */
interface Column {
  key: string;
  label: string;
  sign: string;
  value: (f: Figures) => number;
}

const BEFORE_OTHERS: readonly Column[] = [
  { key: "opening", label: "Inicial", sign: "", value: (f) => f.opening },
  { key: "received", label: "Recibido", sign: "+", value: (f) => f.received },
  { key: "transferIn", label: "Entra", sign: "+", value: (f) => f.transferIn },
  { key: "transferOut", label: "Sale", sign: "−", value: (f) => f.transferOut },
  { key: "sold", label: "Vendido", sign: "−", value: (f) => f.sold },
  { key: "waste", label: "Merma", sign: "−", value: (f) => f.waste },
];
const CLOSING: Column = { key: "closing", label: "Final", sign: "=", value: (f) => f.closing };

/** A movement kind without a column of its own gets one, signed, before the closing stock. */
function equationColumns(otherKinds: readonly string[]): Column[] {
  const others = otherKinds.map((kind): Column => ({ key: `other:${kind}`, label: `Otro: ${kind}`, sign: "±", value: (f) => f.other[kind] ?? 0 }));
  return [...BEFORE_OTHERS, ...others, CLOSING];
}

const SOURCE_NAMES: Record<Source, string> = { sold: "vendido", received: "recibido", transferIn: "entradas", transferOut: "salidas" };

const eur = (cents: number) => formatEur(cents / 100);
/** "sin datos": a figure that is unknown, which is not the same as 0. */
const UNKNOWN = "s/d";
const salesText = (f: Figures, known: Known) => (known.sales === "unknown" ? UNKNOWN : eur(f.revenueCents));
const marginText = (f: Figures, known: Known) =>
  known.sales === "unknown" || f.marginCents === null ? UNKNOWN : `${eur(f.marginCents)}${f.linesWithoutCost > 0 ? "*" : ""}`;

/** Sales and stock can be unknown; deliveries, transfers and waste are records. */
function shownOf(column: Column, known: Known): Shown {
  if (column.key === "sold") return known.sales;
  if (column.key === "opening") return known.opening;
  return column.key === "closing" ? known.closing : "full";
}

/**
 * Movements that did not happen read as a dash, stock always as a number, unknown as "s/d";
 * "†" marks a total that leaves out stock which is not known.
 */
function quantity(f: Figures, column: Column, unit: Unit, known: Known): string {
  const shown = shownOf(column, known);
  if (shown === "unknown") return UNKNOWN;
  const amount = column.value(f);
  const text = amount === 0 && column.key !== "opening" && column.key !== "closing" ? "–" : formatQuantityNumber({ amount, unit });
  return shown === "partial" ? `${text} †` : text;
}

function hasGap(p: DayCloseProduct, shopIndex: number | null): boolean {
  return p.gaps.some((g) => shopIndex === null || g.shopIndex === shopIndex);
}

/**
 * ✓ when the line adds up, else the difference (or "Revisar" when two records disagree).
 * Without sales data there is nothing to check: a dash.
 */
function Balance({ product, figures, shopIndex, known }: { product: DayCloseProduct; figures: Figures; shopIndex: number | null; known: Known }) {
  const gap = hasGap(product, shopIndex);
  if (known.sales === "unknown" && !gap) {
    return (
      <span className="text-ink-muted">
        <span aria-hidden>—</span>
        <span className="sr-only">No se puede comprobar</span>
      </span>
    );
  }
  if (figures.difference === 0 && !gap) {
    return (
      <span className="inline-flex text-primary">
        <Check className="size-5" aria-hidden />
        <span className="sr-only">Cuadra</span>
      </span>
    );
  }
  return (
    <span className="num inline-flex items-center justify-end gap-1 font-bold text-alert-ink">
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      {known.sales === "unknown" || figures.difference === 0 ? "Revisar" : `${figures.difference > 0 ? "+" : ""}${formatQuantityNumber({ amount: figures.difference, unit: product.unit })}`}
    </span>
  );
}

function Flags({ product, scope }: { product: DayCloseProduct; scope: Scope }) {
  const inScope = (list: number[]) => (scope === "all" ? list.length > 0 : list.includes(scope));
  return (
    <>
      {inScope(product.negative) && <Badge tone="alert">Negativo</Badge>}
      {inScope(product.soldOut) && <Badge tone="warn">Agotado</Badge>}
      {inScope(product.highWaste) && <Badge tone="warn">Merma alta</Badge>}
      {inScope(product.offList) && <Badge tone="neutral">Precio</Badge>}
    </>
  );
}

/** What a line cannot say in numbers: disagreements, crates not published, lines without cost. */
function notes(product: DayCloseProduct, shops: DayCloseView["shops"]): string[] {
  const text = (amount: number) => formatQuantity({ amount, unit: product.unit });
  const out = product.gaps.map((g) => `${shops[g.shopIndex].name}: ${SOURCE_NAMES[g.source]} ${text(g.records)} en los registros y ${text(g.ledger)} en el stock`);
  product.unpublishedCrates.forEach((crates, i) => {
    if (crates > 0) out.push(`${shops[i].name}: ${formatCount(crates, CRATE_WORDS)} sin publicar (no cuentan como stock)`);
  });
  if (product.total.linesWithoutCost > 0) out.push(`* Margen sin ${formatCount(product.total.linesWithoutCost, { one: "línea sin coste", other: "líneas sin coste" })}`);
  return out;
}

// ---------------------------------------------------------------------------
// From md up: the table
// ---------------------------------------------------------------------------

const CELL = "border-b border-line px-2 py-2 text-right whitespace-nowrap";
const HEAD = "sticky top-0 z-10 border-b border-line bg-surface px-2 py-3 text-right text-sm font-semibold text-ink-muted whitespace-nowrap";
const FOOT = "sticky bottom-0 z-10 border-t border-field bg-surface px-2 py-3 text-right font-bold whitespace-nowrap";

function FigureCells({
  product,
  figures,
  columns,
  shopIndex,
  known,
  strong,
}: {
  product: DayCloseProduct;
  figures: Figures;
  columns: readonly Column[];
  shopIndex: number | null;
  known: Known;
  strong?: boolean;
}) {
  return (
    <>
      {columns.map((column) => (
        <td
          key={column.key}
          className={cn(
            CELL,
            "num",
            strong && column.key === "closing" && "font-bold",
            column.key === "closing" && known.closing !== "unknown" && figures.closing < 0 && "text-alert-ink",
            shownOf(column, known) === "unknown" && "text-ink-muted",
          )}
        >
          {quantity(figures, column, product.unit, known)}
        </td>
      ))}
      <td className={CELL}>
        <Balance product={product} figures={figures} shopIndex={shopIndex} known={known} />
      </td>
      <td className={cn(CELL, "num")}>{salesText(figures, known)}</td>
      <td className={cn(CELL, "num")}>{marginText(figures, known)}</td>
    </>
  );
}

function ProductRows({
  product,
  shops,
  columns,
  scope,
  open,
  onToggle,
}: {
  product: DayCloseProduct;
  shops: DayCloseView["shops"];
  columns: readonly Column[];
  scope: Scope;
  open: boolean;
  onToggle: () => void;
}) {
  const figures = figuresOf(product, scope);
  const rowNotes = open ? notes(product, shops) : [];
  return (
    <>
      <tr>
        <th scope="row" className="sticky left-0 z-[5] border-b border-line bg-surface p-0 text-left font-normal">
          <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-16 w-full items-center gap-2 px-3 py-1 text-left active:bg-canvas">
            {open ? <ChevronDown className="size-4 shrink-0 text-ink-muted" aria-hidden /> : <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden />}
            <span className="flex min-w-32 max-w-52 flex-col items-start">
              <span className="font-semibold">{product.name}</span>
              <span className="flex flex-wrap items-center gap-1 text-sm text-ink-muted">
                {product.category} · {unitLabel(product.unit)}
                <Flags product={product} scope={scope} />
              </span>
            </span>
          </button>
        </th>
        <FigureCells
          product={product}
          figures={figures}
          columns={columns}
          shopIndex={scope === "all" ? null : scope}
          known={knownOf(shops, product, scope)}
          strong
        />
      </tr>
      {open &&
        shops.map((shop, i) => (
          <tr key={shop.id} className="bg-canvas">
            <th scope="row" className="sticky left-0 z-[5] border-b border-line bg-canvas py-2 pr-3 pl-9 text-left font-semibold whitespace-nowrap">
              <span className="sr-only">{product.name}, </span>
              {shop.name}
            </th>
            <FigureCells product={product} figures={product.shops[i]} columns={columns} shopIndex={i} known={knownOf(shops, product, i)} />
          </tr>
        ))}
      {rowNotes.length > 0 && (
        <tr className="bg-canvas">
          <td colSpan={columns.length + 4} className="border-b border-line px-3 py-2">
            <ul className="num sticky left-3 flex w-fit flex-col gap-1 text-sm">
              {rowNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

function DesktopTable({
  view,
  rows,
  columns,
  scope,
  totals,
  open,
  onToggle,
}: {
  view: DayCloseView;
  rows: DayCloseProduct[];
  columns: readonly Column[];
  scope: Scope;
  totals: TableTotals;
  open: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  const known = knownOfRows(view.shops, rows, scope);
  return (
    <div className="hidden max-h-[75dvh] overflow-auto rounded-card border border-line bg-surface md:block">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">Movimientos del día por producto</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(HEAD, "left-0 z-20 text-left")}>
              Producto
            </th>
            {columns.map(({ key, label, sign }) => (
              <th key={key} scope="col" className={HEAD}>
                {sign && <span aria-hidden>{sign} </span>}
                {label}
              </th>
            ))}
            <th scope="col" className={HEAD}>
              Cuadra
            </th>
            <th scope="col" className={HEAD}>
              Ventas
            </th>
            <th scope="col" className={HEAD}>
              Margen
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <ProductRows key={p.id} product={p} shops={view.shops} columns={columns} scope={scope} open={open.has(p.id)} onToggle={() => onToggle(p.id)} />
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={cn(FOOT, "left-0 z-20 pl-3 text-left")}>
              Total <span className="num font-semibold text-ink-muted">({formatInt(rows.length)})</span>
            </th>
            {columns.map((column) => (
              <td key={column.key} className={cn(FOOT, "num")}>
                {quantity(totals.figures, column, rows[0].unit, known)}
              </td>
            ))}
            <td className={FOOT}>
              {totals.figures.difference === 0 || known.sales === "unknown" ? (
                ""
              ) : (
                <span className="num text-alert-ink">{formatQuantityNumber({ amount: totals.figures.difference, unit: rows[0].unit })}</span>
              )}
            </td>
            <td className={cn(FOOT, "num")}>{salesText(totals.figures, known)}</td>
            <td className={cn(FOOT, "num")}>{marginText(totals.figures, known)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Phones: cards
// ---------------------------------------------------------------------------

function EquationList({ figures, columns, unit, known }: { figures: Figures; columns: readonly Column[]; unit: Unit; known: Known }) {
  return (
    <dl className="num grid grid-cols-2 gap-x-4 text-base">
      {columns.map((column) => (
        <div
          key={column.key}
          className={cn("flex justify-between gap-2", column.key === "closing" && "font-bold", column.key === "closing" && known.closing !== "unknown" && figures.closing < 0 && "text-alert-ink")}
        >
          <dt className="text-ink-muted">
            {column.sign ? `${column.sign} ` : ""}
            {column.label}
          </dt>
          <dd>{quantity(figures, column, unit, known)}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-2">
        <dt className="text-ink-muted">Ventas</dt>
        <dd>{salesText(figures, known)}</dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt className="text-ink-muted">Margen</dt>
        <dd>{marginText(figures, known)}</dd>
      </div>
    </dl>
  );
}

function PhoneCard({
  product,
  shops,
  columns,
  scope,
  open,
  onToggle,
}: {
  product: DayCloseProduct;
  shops: DayCloseView["shops"];
  columns: readonly Column[];
  scope: Scope;
  open: boolean;
  onToggle: () => void;
}) {
  const figures = figuresOf(product, scope);
  const known = knownOf(shops, product, scope);
  const shown = scope === "all" ? shops.map((_, i) => i) : [scope];
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-16 w-full items-start gap-3 px-4 py-3 text-left active:bg-canvas">
        <span className="min-w-0 grow">
          <span className="flex flex-wrap items-center gap-2 font-semibold">
            {product.name}
            <Flags product={product} scope={scope} />
          </span>
          <span className="num block text-sm text-ink-muted">
            Vendido {known.sales === "unknown" ? UNKNOWN : formatQuantity({ amount: figures.sold, unit: product.unit })} · Quedan{" "}
            <span className={cn(known.closing !== "unknown" && figures.closing < 0 && "text-alert-ink")}>
              {known.closing === "unknown" ? UNKNOWN : `${formatQuantity({ amount: figures.closing, unit: product.unit })}${known.closing === "partial" ? " †" : ""}`}
            </span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className="num font-bold">{salesText(figures, known)}</span>
          <span className="text-sm">
            <Balance product={product} figures={figures} shopIndex={scope === "all" ? null : scope} known={known} />
          </span>
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-3 bg-canvas px-4 py-3">
          {shown.map((i) => (
            <div key={shops[i].id}>
              <h4 className="font-bold">{shops[i].name}</h4>
              <EquationList figures={product.shops[i]} columns={columns} unit={product.unit} known={knownOf(shops, product, i)} />
            </div>
          ))}
          {scope === "all" && (
            <div className="border-t border-field pt-2">
              <h4 className="font-bold">Total</h4>
              <EquationList figures={product.total} columns={columns} unit={product.unit} known={knownOf(shops, product, "all")} />
            </div>
          )}
          {notes(product, shops).map((n) => (
            <p key={n} className="num text-sm">
              {n}
            </p>
          ))}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// The whole section
// ---------------------------------------------------------------------------

export function ProductTable({ view }: { view: DayCloseView }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [scope, setScope] = useState<Scope>("all");
  const [sort, setSort] = useState<SortKey>("revenue");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const filter: TableFilter = useDeferredFilter({ query, category, onlyIssues, scope });
  const rows = sortProducts(filterProducts(view.products, filter), filter.scope, sort, direction);
  const totals = tableTotals(view, rows, filter);
  const filtered = isFiltered(filter);
  const columns = equationColumns(view.otherKinds);
  const inScope = filterProducts(view.products, { ...NO_FILTER, scope: filter.scope }).length;

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // Totals leave out what is unknown, and the screen says so.
  const left = filter.scope === "all" ? view.shops.filter((s) => !s.salesKnown).map((s) => s.name) : [];
  const unknownStock = view.products.some((p) => p.stock.some((s) => !s.opening || !s.closing));
  const unknown = view.shops.some((s) => !s.salesKnown) || unknownStock;

  const download = () => downloadTextFile(dayCloseFileName(view.day, filtered), dayCloseCsv(view, rows, filter));

  return (
    <section aria-labelledby="products-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="products-heading" className="text-xl font-bold">
          Por producto
        </h2>
        <Button icon={<Download className="size-5" aria-hidden />} onClick={download} disabled={rows.length === 0}>
          Descargar CSV
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <TextField
          id="product-search"
          label="Buscar producto"
          type="search"
          value={query}
          onValueChange={setQuery}
          leading={<Search className="size-5" aria-hidden />}
          className="grow basis-56"
        />
        <Toggle checked={onlyIssues} onChange={setOnlyIssues} label="Solo incidencias" tone="primary" />
      </div>
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          label="Tienda"
          value={scope}
          onChange={setScope}
          options={[{ value: "all", label: "Total" }, ...view.shops.map((s, i) => ({ value: i, label: s.name }))]}
        />
      </div>
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          label="Categoría"
          value={category}
          onChange={setCategory}
          options={[{ value: "all", label: "Todas" }, ...CATEGORY_BRACKETS.map((c) => ({ value: c as string, label: c }))]}
        />
      </div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 overflow-x-auto">
          <SegmentedControl
            label="Ordenar por"
            value={sort}
            onChange={(key) => {
              setSort(key);
              setDirection(SORTS.find((s) => s.value === key)?.direction ?? "desc");
            }}
            options={SORTS}
          />
        </div>
        <IconButton
          label={direction === "asc" ? "Orden ascendente; cambiar a descendente" : "Orden descendente; cambiar a ascendente"}
          variant="secondary"
          icon={direction === "asc" ? <ArrowUpNarrowWide aria-hidden /> : <ArrowDownNarrowWide aria-hidden />}
          onClick={() => setDirection(direction === "asc" ? "desc" : "asc")}
        />
      </div>

      <p role="status" className="num text-sm text-ink-muted">
        {rows.length === inScope
          ? formatCount(rows.length, { one: "producto", other: "productos" })
          : `${formatInt(rows.length)} de ${formatCount(inScope, { one: "producto", other: "productos" })} · los totales son de los que se ven`}
        {left.length > 0 && ` · las ventas totales no incluyen ${left.join(", ")} (sin datos de ventas)`}
        {unknown && ` · "s/d" es "sin datos"`}
        {unknownStock && " · el stock solo se da cuando hay ventas de todos los días desde que llegó; † es un total sin el stock desconocido"}
      </p>

      {rows.length === 0 ? (
        <Card className="p-4 text-ink-muted">Ningún producto con estos filtros.</Card>
      ) : (
        <>
          <DesktopTable view={view} rows={rows} columns={columns} scope={filter.scope} totals={totals} open={open} onToggle={toggle} />
          <div className="flex flex-col gap-3 md:hidden">
            <Card className="p-4">
              <h3 className="font-bold">
                Total <span className="num font-semibold text-ink-muted">({formatInt(rows.length)})</span>
              </h3>
              <EquationList figures={totals.figures} columns={columns} unit={rows[0].unit} known={knownOfRows(view.shops, rows, filter.scope)} />
            </Card>
            <Card>
              <ul aria-label="Productos" className="flex flex-col divide-y divide-line">
                {rows.map((p) => (
                  <PhoneCard key={p.id} product={p} shops={view.shops} columns={columns} scope={filter.scope} open={open.has(p.id)} onToggle={() => toggle(p.id)} />
                ))}
              </ul>
            </Card>
          </div>
          {totals.rowMarginCents !== null && (
            <p className="num text-sm text-ink-muted">
              El margen total es el del informe nocturno, redondeado una vez por tienda; sumando las filas redondeadas sale {eur(totals.rowMarginCents)}.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** Typing stays instant with hundreds of rows: the table follows a deferred copy of the filters. */
function useDeferredFilter(filter: TableFilter): TableFilter {
  const query = useDeferredValue(filter.query);
  return { ...filter, query };
}
