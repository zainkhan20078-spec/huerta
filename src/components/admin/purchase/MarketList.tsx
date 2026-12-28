"use client";

import { ArrowLeft, Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { int, keepTogether, NOTHING, UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { categoryLabel } from "@/lib/day-close/ledger";
import { CRATE_WORDS, formatCount, formatInt, pluralWord } from "@/lib/money";
import { onDay } from "@/lib/purchase/reasons";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { purchaseGroups } from "@/lib/purchase/view";
import { countedCaption, dateLine, NOTHING_TO_BUY, purchaseTitle, stockText } from "@/lib/purchase/words";
import { KeyLink } from "../KeyLink";
import { SearchField } from "../SearchField";
import { Change } from "./Change";
import { CountedDays } from "./CountedDays";
import { useTicks } from "./useTicks";

/** On a phone this screen is the list taken to the market: its own header replaces the owner's. */
const OWN_HEADER = "@media (max-width:639px){body:has([data-market]) [data-admin-header]{display:none}}";

function Row({ row, ticked, onTick, onOpen }: { row: PurchaseRow; ticked: boolean; onTick: () => void; onOpen: () => void }) {
  // Struck through and muted, but still 7:1: a wrong tick has to be found and undone.
  const done = ticked && "text-ink-muted line-through decoration-2";
  return (
    <li className={cn("grid min-h-16 grid-cols-[4rem_2rem_minmax(0,1fr)_auto] items-center gap-x-2 pr-4 pl-1", ticked && "bg-canvas")}>
      <button type="button" role="checkbox" aria-checked={ticked} aria-label={`${row.name}: comprado`} onClick={onTick} className="grid size-16 place-items-center rounded-key focus-visible:-outline-offset-4 active:scale-[0.98]">
        <span aria-hidden className={cn("grid size-8 place-items-center rounded-tag border-2 text-white", ticked ? "border-primary bg-primary" : "border-field bg-surface")}>
          {ticked && <Check className="size-6" strokeWidth={3} />}
        </span>
      </button>
      <span className={cn("cartel text-right text-2xl leading-7", done)}>{int(row.crates)}</span>
      <button type="button" onClick={onOpen} className="flex min-h-16 min-w-0 flex-col justify-center rounded-tag py-1 text-left focus-visible:-outline-offset-4">
        <span className={cn("leading-5 font-semibold wrap-break-word", done)}>{row.name}</span>
        {row.reason !== NOTHING && row.reason !== "" && <span className="text-sm text-ink-muted">{row.reason}</span>}
        {row.doubt !== null && <span className="text-sm text-ink-muted">{keepTogether(row.doubt)}</span>}
      </button>
      <Change row={row} />
    </li>
  );
}

/** Bought crates of all, as a figure and a bar. */
function Progress({ bought, total }: { bought: number; total: number }) {
  return (
    <div>
      <p className="flex items-baseline gap-2">
        <span className="cartel text-4xl">{formatInt(bought)}</span> de {formatInt(total)} {pluralWord(total, CRATE_WORDS)} {pluralWord(total, { one: "comprada", other: "compradas" })}
      </p>
      <div role="progressbar" aria-label="Cajas compradas" aria-valuemin={0} aria-valuemax={total} aria-valuenow={bought} className="mt-1.5 h-2 rounded-full bg-line">
        <div className="h-2 rounded-full bg-primary" style={{ width: `${total === 0 ? 0 : (bought / total) * 100}%` }} />
      </div>
    </div>
  );
}

const LIST = "divide-y divide-line border-y border-line bg-surface";

/** Under sm: what to buy, ticked off as it is bought; a tap on a name opens its sum. `tools`: what is not needed at the stalls. */
export function MarketList({
  view,
  rows,
  english,
  notices,
  tools,
  onOpen,
}: {
  view: PurchaseView;
  rows: readonly PurchaseRow[];
  english: string;
  notices: ReactNode;
  tools: ReactNode;
  onOpen: (row: PurchaseRow) => void;
}) {
  const { ticked, toggle } = useTicks(view.day);
  const [query, setQuery] = useState("");
  const [showRest, setShowRest] = useState(false);
  const buy = rows.filter((r) => r.crates > 0);
  const total = buy.reduce((acc, r) => acc + r.crates, 0);
  const bought = buy.filter((r) => ticked.has(r.id)).reduce((acc, r) => acc + r.crates, 0);
  const searching = query.trim() !== "";
  const byName = (a: PurchaseRow, b: PurchaseRow) => a.name.localeCompare(b.name, "es");
  const usual = rows.filter((r) => r.crates === 0 && (r.usualCrates ?? 0) > 0).sort(byName);
  const rest = rows.filter((r) => r.crates === 0 && (r.usualCrates ?? 0) === 0).sort(byName);

  const skipped = (list: readonly PurchaseRow[]) => (
    <ul className={LIST}>
      {list.map((r) => {
        const stock = stockText(r);
        return (
          <li key={r.id} className="flex min-h-10 items-center justify-between gap-3 px-4 py-1">
            <span className="font-semibold">{r.name}</span>
            <span className={cn("shrink-0", (stock === UNKNOWN || stock === NOTHING) && "text-ink-muted")}>{stock}</span>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div data-market className="num -mx-4 -mt-4 sm:hidden print:hidden">
      <style>{OWN_HEADER}</style>
      <header className="sticky top-[var(--demo-strip,0px)] z-10 border-b border-line bg-surface px-4 pt-2.5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold">{purchaseTitle(view.day, view.today)}</h1>
            <p className="text-sm text-ink-muted">{dateLine(view.day)}</p>
          </div>
          <KeyLink href="/admin" label="Volver al resumen" icon={<ArrowLeft className="size-7" aria-hidden />} />
        </div>
        {total > 0 && <Progress bought={bought} total={total} />}
      </header>
      <div className="flex flex-col gap-3 px-4 py-3">
        <InEnglish>{english}</InEnglish>
        <CountedDays days={view.countedDays} bought={view.day} today={view.today} caption={countedCaption(view)} />
        {notices}
        <SearchField label="Buscar producto" value={query} onValueChange={setQuery} />
      </div>
      {purchaseGroups(searching ? rows : buy, { list: "all", query }).map((group) => {
        const fiesta = view.categoryFiestas.find((f) => f.category === group.category);
        return (
          <section key={group.category} aria-label={categoryLabel(group.category)}>
            <div className="flex flex-wrap items-baseline gap-x-2 px-4 pt-3 pb-1.5">
              <h2 className="font-bold">
                {categoryLabel(group.category)}, {formatCount(group.crates, CRATE_WORDS)}
              </h2>
              {fiesta && (
                <p className="text-sm text-ink-muted">
                  {fiesta.name} {onDay(fiesta.date, view.today)}: {fiesta.effect}
                </p>
              )}
            </div>
            <ul className={LIST}>
              {group.rows.map((row) => (
                <Row key={row.id} row={row} ticked={ticked.has(row.id)} onTick={() => toggle(row.id)} onOpen={() => onOpen(row)} />
              ))}
            </ul>
          </section>
        );
      })}
      {searching && purchaseGroups(rows, { list: "all", query }).length === 0 && <p className="px-4 py-6 text-ink-muted">Ningún producto con ese nombre.</p>}
      {!searching && buy.length === 0 && <p className="px-4 py-6 text-ink-muted">{NOTHING_TO_BUY}</p>}
      {!searching && usual.length > 0 && (
        <section aria-labelledby="not-today">
          <div className="px-4 pt-4 pb-1.5">
            <h2 id="not-today" className="font-bold">
              Esta vez no, aunque sueles pedirlos
            </h2>
            <p className="text-sm text-ink-muted">{formatCount(usual.length, { one: "producto", other: "productos" })}, con las cajas que quedan en las tiendas</p>
          </div>
          {skipped(usual)}
        </section>
      )}
      {!searching && showRest && rest.length > 0 && (
        <section aria-labelledby="not-needed">
          <h2 id="not-needed" className="px-4 pt-4 pb-1.5 font-bold">
            No hacen falta
          </h2>
          {skipped(rest)}
        </section>
      )}
      <div className="flex flex-col gap-3 px-4 pt-4">
        {!searching && !showRest && rest.length > 0 && (
          <Button size="lg" fullWidth onClick={() => setShowRest(true)}>
            {rest.length === 1 ? "Ver el que no hace falta" : `Ver los ${rest.length} que no hacen falta`}
          </Button>
        )}
        {tools}
        <p className="text-sm text-ink-muted">Lo marcado se guarda en este móvil.</p>
      </div>
    </div>
  );
}
