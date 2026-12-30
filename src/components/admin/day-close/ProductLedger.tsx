"use client";

import { Download } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { downloadTextFile } from "@/lib/client/download";
import { cn } from "@/lib/cn";
import { dayCloseCsv, dayCloseFileName } from "@/lib/day-close/csv";
import { buildLedger, FIRST_DIRECTION, scopeLabel } from "@/lib/day-close/ledger";
import type { DayCloseView } from "@/lib/day-close/types";
import { filterProducts, isFiltered, NO_FILTER, sortProducts, type Scope, type SortKey } from "@/lib/day-close/view";
import { formatCount } from "@/lib/money";
import { SearchField } from "../SearchField";
import { LedgerList } from "./LedgerList";
import { LedgerTable, type LedgerSort } from "./LedgerTable";

/** "Por producto": search, shop, the ledger (a table from lg, a list below) and its download. */
export function ProductLedger({ view, title = "Por producto" }: { view: DayCloseView; title?: string }) {
  const byUnit = view.products.some((p) => p.unit === "unit");
  const headingId = byUnit ? "unit-products-heading" : "products-heading";
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [sort, setSort] = useState<LedgerSort | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  // Typing stays instant with hundreds of rows: the table follows a deferred copy of the text.
  const filter = { ...NO_FILTER, query: useDeferredValue(query), scope };
  const inScope = filterProducts(view.products, { ...NO_FILTER, scope }).length;
  const found = filterProducts(view.products, filter);
  const rows = sort === null ? found : sortProducts(found, scope, sort.key, sort.direction);
  const ledger = buildLedger(view, rows, scope, sort !== null);
  const label = scopeLabel(view);

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  /** A head sorts its own way first, the other way next; "Producto" goes back to the categories. */
  const sortBy = (key: SortKey) =>
    setSort((current) => {
      if (key === "name") return null;
      if (current?.key !== key) return { key, direction: FIRST_DIRECTION[key] };
      return { key, direction: current.direction === "asc" ? "desc" : "asc" };
    });

  const shared = { view, ledger, shown: rows.length, all: inScope, open, onToggle: toggle };

  return (
    <section aria-labelledby={headingId} className="@container/page mt-8 lg:mt-10 print:hidden">
      <div className="mb-3 grid grid-cols-[1fr_auto] items-center gap-3 lg:grid-cols-[1fr_minmax(12.5rem,18.75rem)_auto_auto] big-text:grid-cols-[1fr_auto] print:hidden">
        {/* The longer title of packaged goods wraps: on one line it pushed "CSV" off a 1024 px screen. */}
        <h2 id={headingId} className={cn("text-xl font-bold", !byUnit && "whitespace-nowrap max-sm:whitespace-normal big-text:whitespace-normal")}>
          {title}
        </h2>
        <Button
          size="lg"
          aria-label="Descargar la tabla en CSV"
          icon={<Download className="size-6" aria-hidden />}
          disabled={rows.length === 0}
          onClick={() =>
            downloadTextFile(
              byUnit ? dayCloseFileName(view.day, isFiltered(filter)).replace(".csv", "-envasados.csv") : dayCloseFileName(view.day, isFiltered(filter)),
              dayCloseCsv(
                view,
                ledger.sections.flatMap((s) => s.rows.map((r) => r.product)),
                filter,
              ),
            )
          }
          className="lg:order-last big-text:order-none"
        >
          CSV
        </Button>
        <SearchField label="Buscar producto" value={query} onValueChange={setQuery} className="col-span-full lg:col-span-1 big-text:col-span-full" />
        <SegmentedControl
          label="Tienda"
          value={scope}
          onChange={setScope}
          fullWidth
          className="col-span-full max-lg:[&>button]:px-1 lg:col-span-1 lg:[&>button]:min-w-28 lg:[&>button]:flex-none big-text:col-span-full big-text:flex-wrap"
          options={[
            {
              value: "all",
              label: (
                <span className="whitespace-nowrap">
                  <span className="lg:hidden">{label.short}</span>
                  <span className="max-lg:hidden">{label.long}</span>
                </span>
              ),
            },
            ...view.shops.map((s, i) => ({ value: i, label: s.name })),
          ]}
        />
      </div>
      <p role="status" className="sr-only">
        {formatCount(rows.length, { one: "producto", other: "productos" })}
      </p>
      {rows.length === 0 ? (
        <p className="py-6 text-ink-muted">{inScope === 0 ? "Ningún producto con stock ni movimientos ese día." : "Ningún producto con ese nombre."}</p>
      ) : (
        <>
          {/* With very large text the table's columns do not fit: the phone's list does. */}
          <div className="max-lg:hidden big-text:hidden">
            <LedgerTable
              {...shared}
              caption={`Cada producto, en ${ledger.per}: ${scope === "all" ? label.long : view.shops[scope].name}`}
              oneShop={scope !== "all"}
              sort={sort}
              onSort={sortBy}
            />
          </div>
          <div className="lg:hidden big-text:block">
            <LedgerList {...shared} scope={scope} />
          </div>
        </>
      )}
    </section>
  );
}
