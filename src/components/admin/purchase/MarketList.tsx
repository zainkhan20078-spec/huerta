"use client";

import { ArrowLeft, Check, ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { int, keepTogether, NOTHING, UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { categoryLabel } from "@/lib/day-close/ledger";
import { CRATE_WORDS, formatCount, formatInt, pluralWord } from "@/lib/money";
import { eurOf, ownNote, savedSentence } from "@/lib/purchase/order-words";
import { onDay } from "@/lib/purchase/reasons";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { countOf, purchaseGroups } from "@/lib/purchase/view";
import { dateLine, NOTHING_TO_BUY, purchaseTitle, stockText } from "@/lib/purchase/words";
import { KeyLink } from "../KeyLink";
import { SearchField } from "../SearchField";
import { Change } from "./Change";
import { CountedDays } from "./CountedDays";
import { NowAndThen } from "./UsualModal";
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

/** While his order or its money show: the whole row ticks, and only the chevron opens the product. */
function OrderRow({ row, money, ticked, onTick, onOpen }: { row: PurchaseRow; money: boolean; ticked: boolean; onTick: () => void; onOpen: () => void }) {
  const done = ticked && "text-ink-muted line-through decoration-2";
  const note = ownNote(row);
  const usual = row.usualCrates !== null && row.usualCrates !== row.crates ? `Pedido habitual: ${int(row.usualCrates)}` : null;
  const under = [usual, note === null && row.reason !== NOTHING && row.reason !== "" ? row.reason : null].filter((t) => t !== null).join(". ");
  // Nothing to buy of it, so nothing to tick: the search found it to be ordered, and the row opens it.
  if (row.crates === 0 && !ticked) {
    // Nothing to tick: what to count stands under the name.
    return (
      <li>
        <button type="button" onClick={onOpen} aria-label={`Ver ${row.name}`} className="flex min-h-16 w-full items-center gap-2 py-1 pl-4 text-left focus-visible:-outline-offset-4">
          <span className="w-8 shrink-0" />
          <span className="cartel w-9 shrink-0 text-right text-2xl leading-7 text-ink-muted">{(row.own ? row.own.calculated === null && row.own.mine === null : row.unsure) ? NOTHING : int(row.crates)}</span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="leading-5 font-semibold wrap-break-word">{row.name}</span>
            {note !== null && <span className={cn("text-sm font-semibold", note.amber ? "w-fit rounded-tag bg-warn-soft px-1 text-warn-ink" : "text-ink-muted")}>{note.text}</span>}
            {under !== "" && <span className="text-sm text-ink-muted">{under}</span>}
          </span>
          <span className="grid w-16 shrink-0 place-items-center">
            <ChevronRight className="size-7" aria-hidden />
          </span>
        </button>
      </li>
    );
  }
  return (
    <li className={cn("flex min-h-16 items-stretch", ticked && "bg-canvas")}>
      <button type="button" role="checkbox" aria-checked={ticked} aria-label={`${row.name}: comprado`} onClick={onTick} className="flex min-w-0 flex-1 items-center gap-2 py-1 pl-4 text-left focus-visible:-outline-offset-4">
        <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-tag border-2 text-white", ticked ? "border-primary bg-primary" : "border-field bg-surface")}>
          {ticked && <Check className="size-6" strokeWidth={3} />}
        </span>
        <span className={cn("cartel w-9 shrink-0 text-right text-2xl leading-7", done)}>{int(row.crates)}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn("leading-5 font-semibold wrap-break-word", done)}>{row.name}</span>
          {note !== null && <span className={cn("text-sm font-semibold", note.amber ? "w-fit rounded-tag bg-warn-soft px-1 text-warn-ink" : "text-ink-muted")}>{note.text}</span>}
          {under !== "" && <span className="text-sm text-ink-muted">{under}</span>}
          {row.doubt !== null && <span className={cn("text-sm", row.doubtAmber && note?.amber !== true ? "w-fit rounded-tag bg-warn-soft px-1 font-semibold text-warn-ink" : "text-ink-muted")}>{keepTogether(row.doubt)}</span>}
        </span>
        {money && <span className="shrink-0 text-ink-muted">{row.crates === 0 ? NOTHING : row.own?.cents == null ? UNKNOWN : eurOf(row.own.cents).replace(/\s€$/, "")}</span>}
      </button>
      <button type="button" onClick={onOpen} aria-label={`Ver ${row.name}`} className="grid w-16 shrink-0 place-items-center self-stretch focus-visible:-outline-offset-4 active:bg-line">
        <ChevronRight className="size-7" aria-hidden />
      </button>
    </li>
  );
}

/** Bought crates of all, as a figure and a bar. */
function Progress({ bought, total, packaged }: { bought: number; total: number; packaged?: { bought: number; total: number } }) {
  return (
    <div>
      <p className="flex items-baseline gap-2">
        <span className="cartel text-4xl">{formatInt(bought)}</span> de {formatInt(total)} {pluralWord(total, CRATE_WORDS)} {pluralWord(total, { one: "comprada", other: "compradas" })}
        {packaged && packaged.total > 0 && `, y ${formatInt(packaged.bought)} de ${formatInt(packaged.total)} de envasados`}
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
  today,
  caption,
  head,
  keys,
  waiting,
}: {
  /** Changes not yet on the server. */
  waiting: boolean;
  today: string;
  caption: string;
  /** Under the header, always in sight: the money and what became of his changes. */
  head?: ReactNode;
  /** At the end of the list: "Dejar el pedido así". */
  keys?: ReactNode;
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
  const order = view.order;
  const [showSkipped, setShowSkipped] = useState(false);
  // A line he set to 0 just now stays in sight.
  const buy = rows.filter((r) => r.crates > 0 || (r.listed ?? false) || (r.own?.listed ?? false));
  // Crates of weighed goods and cases of packaged ones are counted apart.
  const casesOf = (unit: PurchaseRow["unit"], some: readonly PurchaseRow[]) => some.filter((r) => r.unit === unit).reduce((acc, r) => acc + r.crates, 0);
  const tickedRows = buy.filter((r) => ticked.has(r.id));
  const total = casesOf("g", buy);
  const bought = casesOf("g", tickedRows);
  const packaged = { total: casesOf("unit", buy), bought: casesOf("unit", tickedRows) };
  const searching = query.trim() !== "";
  const byName = (a: PurchaseRow, b: PurchaseRow) => a.name.localeCompare(b.name, "es");
  const listed = countOf(rows, "order");
  const usual = rows.filter((r) => r.crates === 0 && !r.listed && !r.own?.listed && (r.usualCrates ?? 0) > 0).sort(byName);
  const rest = rows.filter((r) => r.crates === 0 && !r.listed && !r.own?.listed && (r.usualCrates ?? 0) === 0).sort(byName);

  const skipped = (list: readonly PurchaseRow[]) => (
    <ul className={LIST}>
      {list.map((r) => {
        const stock = stockText(r);
        if (order) {
          return (
            <li key={r.id}>
              <button type="button" onClick={() => onOpen(r)} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-1 text-left focus-visible:-outline-offset-4">
                <span className="font-semibold">{r.name}</span>
                <span className={cn("shrink-0", (stock === UNKNOWN || stock === NOTHING) && "text-ink-muted")}>{stock}</span>
              </button>
            </li>
          );
        }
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
      {/* Pulling the page down must not reload it: without signal it would be gone. */}
      <style>{order ? `${OWN_HEADER}@media (max-width:639px){html,body{overscroll-behavior-y:contain}html [data-market] :is(a,button,input){scroll-margin-top:calc(var(--demo-strip,0px) + 17rem)}}` : OWN_HEADER}</style>
      <header className="sticky top-[calc(var(--demo-strip,0px)+var(--copy-line,0px))] z-10 border-b border-line bg-surface px-4 pt-2.5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold">{purchaseTitle(view.day, today)}</h1>
            <p className="text-sm text-ink-muted">{dateLine(view.day)}</p>
          </div>
          <KeyLink href="/admin" label="Volver al resumen" icon={<ArrowLeft className="size-7" aria-hidden />} />
        </div>
        {total + packaged.total > 0 && <Progress bought={bought} total={total} packaged={packaged} />}
        {head}
        {order?.writing && !waiting && <p className="mt-1 text-sm text-ink-muted">{savedSentence(order.updatedAt, today) ?? "\u00a0"}</p>}
      </header>
      <div className="flex flex-col gap-3 px-4 py-3">
        <InEnglish>{english}</InEnglish>
        <CountedDays days={view.countedDays} bought={view.day} today={today} caption={caption} />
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
              {order?.money && <span className="ml-auto font-semibold">{eurOf(group.rows.reduce((acc, r) => acc + (r.crates > 0 ? (r.own?.cents ?? 0) : 0), 0))}</span>}
              {fiesta && (
                <p className="text-sm text-ink-muted">
                  {fiesta.name} {onDay(fiesta.date, view.today)}: {fiesta.effect}
                </p>
              )}
            </div>
            <ul className={LIST}>
              {group.rows.map((row) =>
                order ? (
                  <OrderRow key={row.id} row={row} money={order.money} ticked={ticked.has(row.id)} onTick={() => toggle(row.id)} onOpen={() => onOpen(row)} />
                ) : (
                  <Row key={row.id} row={row} ticked={ticked.has(row.id)} onTick={() => toggle(row.id)} onOpen={() => onOpen(row)} />
                ),
              )}
            </ul>
          </section>
        );
      })}
      {searching && purchaseGroups(rows, { list: "all", query }).length === 0 && <p className="px-4 py-6 text-ink-muted">Ningún producto con ese nombre.</p>}
      {!searching && listed === 0 && (!order || rows.some((r) => r.own?.calculated !== null)) && <p className="px-4 py-6 text-ink-muted">{NOTHING_TO_BUY}</p>}
      {!searching && order && usual.length > 0 && !showSkipped && (
        <div className="px-4 pt-4">
          <Button size="lg" fullWidth onClick={() => setShowSkipped(true)}>
            {usual.length === 1 ? "Ver 1 del pedido habitual que esta vez no" : `Ver ${usual.length} del pedido habitual que esta vez no`}
          </Button>
        </div>
      )}
      {!searching && (!order || showSkipped) && usual.length > 0 && (
        <section aria-labelledby="not-today">
          <div className="px-4 pt-4 pb-1.5">
            <h2 id="not-today" className="font-bold">
              Del pedido habitual, esta vez no
            </h2>
            <p className="text-sm text-ink-muted">{formatCount(usual.length, { one: "producto", other: "productos" })}, con las cajas que quedan en las tiendas</p>
          </div>
          {skipped(usual)}
        </section>
      )}
      {!searching && showRest && rest.length > 0 && (
        <section aria-labelledby="not-needed">
          <h2 id="not-needed" className="px-4 pt-4 pb-1.5 font-bold">
            Sin pedido habitual, no hacen falta
          </h2>
          {skipped(rest)}
        </section>
      )}
      {!searching && order?.writing && (
        <div className="px-4">
          <NowAndThen view={view} onOpen={onOpen} />
        </div>
      )}
      <div className="flex flex-col gap-3 px-4 pt-4">
        {keys}
        {!searching && !showRest && rest.length > 0 && (
          <Button size="lg" fullWidth onClick={() => setShowRest(true)}>
            {rest.length === 1 ? "Ver 1 sin pedido habitual que no hace falta" : `Ver ${rest.length} sin pedido habitual que no hacen falta`}
          </Button>
        )}
        {tools}
        <p className="text-sm text-ink-muted">Lo marcado se guarda en este móvil.</p>
      </div>
    </div>
  );
}
