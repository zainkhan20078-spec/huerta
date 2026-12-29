"use client";

import { InEnglish } from "@/components/demo/InEnglish";
import { useEffect, useRef, useState } from "react";
import { Toast, TOAST_MS, UNDO_MS, type ToastLine } from "@/components/ui/Toast";
import { useKeepAwake } from "@/hooks/useKeepAwake";
import { useTransient } from "@/hooks/useTransient";
import { confirmed, doubtBefore, inOpenedOrder, isTicked, changedFrom, seenOnScreen, settled, shownPrice, toggleTick } from "@/lib/closing/prices";
import {
  confirmedLine,
  DONE_KEY,
  doubtWords,
  HOW_TO,
  LIST_TITLE,
  NEVER_USED,
  NO_LIST_YET,
  NONE_NEW,
  NOT_STORED,
  OFFER_HOW_TO,
  offlineLine,
  oldestSince,
  savedToast,
  sinceLine,
  tickedLine,
  TOO_LATE,
  UNDONE,
} from "@/lib/closing/price-words";
import type { ChangedPrice } from "@/lib/closing/types";
import { cn } from "@/lib/cn";
import { formatCount } from "@/lib/money";
import { randomUuid } from "@/lib/pos/device";
import { AskPanel } from "../closing/AskPanel";
import { ActColumn, StepFrame } from "../closing/frame";
import { useOnTablet } from "../closing/UnfinishedLine";
import { useTill } from "../till-context";
import { priceColumns, PriceRow } from "./PriceRow";
import { usePriceList } from "./usePriceList";

/** Polls come every 30 s at most: with none for this long, what is shown may be old. */
const STALE_MS = 2 * 60_000;
const TICK_MS = 15_000;

/** "Precios nuevos": what to key into the scales by hand, and the word that it is done. */
export function PriceList() {
  const { closing, clock, outbox, sales, polledAt } = useTill();
  const { known, list, waiting, draft, save } = usePriceList();
  useKeepAwake(true);

  const [time, setTime] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setTime(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  /** The order the list had when it was opened; null while there is nothing to key in. */
  const [opened, setOpened] = useState<readonly string[] | null>(null);
  if (waiting.length > 0 && opened === null) setOpened(waiting.map((r) => r.product_id));
  else if (waiting.length === 0 && opened !== null) setOpened(null);
  const shown = inOpenedOrder(waiting, opened);

  // What has been on screen is remembered, so that a change can be said, and a tick goes with its price.
  // Not while the page is being taken over from the server: the ticks stored on the tablet are not read yet there,
  // and saving then would wipe them (the list is what the tablet may open on).
  const onTablet = useOnTablet();
  useEffect(() => {
    if (!onTablet || !closing?.prices) return;
    const next = seenOnScreen(draft, list, waiting, clock.now().toISOString());
    if (next !== draft) save(next);
  });

  /** The rows the question is about; only these are sent, whatever arrives meanwhile. */
  const [asked, setAsked] = useState<readonly ChangedPrice[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [toast, showToast, clearToast] = useTransient<ToastLine>(TOAST_MS);
  const storing = useRef(false);

  const offline = !sales.online || sales.offline || outbox.status.offline;
  const stale = offline || (polledAt !== null && time - polledAt > STALE_MS);
  const listAt = polledAt === null ? draft.last?.at : new Date(polledAt + clock.wrongBy()).toISOString();
  const now = clock.now();

  const undo = async (id: string) => {
    showToast((await outbox.undo(id)) ? UNDONE : TOO_LATE);
  };

  const send = async (rows: readonly ChangedPrice[]) => {
    if (storing.current || rows.length === 0) return;
    storing.current = true;
    const id = randomUuid();
    const at = clock.now().toISOString();
    try {
      await outbox.submit({
        id,
        kind: "prices_set",
        payload: { prices: rows.map(shownPrice) },
        label: { title: "Precios nuevos", detail: formatCount(rows.length, { one: "precio", other: "precios" }) },
        hold: true,
      });
      setProblem(null);
      save(confirmed(draft, rows, at));
      showToast({ text: savedToast(rows.length, offline), key: { label: "Deshacer", onPress: () => void undo(id) } }, UNDO_MS);
    } catch {
      setProblem(NOT_STORED);
    } finally {
      storing.current = false;
      setAsked(null);
    }
  };

  // Asked about only what is still there: a confirmation from another tablet takes rows away.
  const still = asked && shown.filter((o) => asked.some((r) => r.product_id === o.row.product_id));
  const doubt = still ? doubtBefore(still, draft) : null;
  const pressDone = () => {
    if (doubtBefore(shown, draft)) setAsked(waiting);
    else void send(waiting);
  };

  const shopConfirmed = Boolean(closing?.prices_confirmed_at);
  const done = waiting.length === 0 ? settled(draft, closing?.prices_confirmed_at ?? null) : null;
  const rows = done ? done.rows : waiting;
  const withCode = rows.some((r) => r.code !== null);
  const ticked = waiting.filter((r) => isTicked(draft, r)).length;
  const hasOffer = waiting.some((r) => r.offer_units !== null || r.old_offer_units !== null);

  const head = (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-2xl font-bold">{LIST_TITLE}</h2>
        {waiting.length > 0 && <p className="num text-ink-muted">{sinceLine(oldestSince(waiting), now)}</p>}
      </div>
      <InEnglish>Key each new price into the shop&apos;s own scale, and tick it here.</InEnglish>
      {stale && listAt && <p className="num font-semibold text-warn-ink">{offlineLine(listAt, now)}</p>}
      {problem && (
        <p role="alert" className="font-semibold text-alert-ink">
          {problem}
        </p>
      )}
      {done && (
        <p role="status" className="num text-lg">
          {!known ? NO_LIST_YET : [NONE_NEW, done.at ? confirmedLine(done.at, now, done.mine) : draft.last === null ? NEVER_USED : null].filter(Boolean).join(" ")}
        </p>
      )}
    </div>
  );

  const table = rows.length > 0 && (
    <div className="flex flex-col gap-1">
      <p aria-hidden className={cn("hidden gap-x-3 px-4 text-sm font-semibold text-ink-muted @min-[46rem]:grid", priceColumns(withCode))}>
        <span />
        {withCode && <span className="text-right">Código</span>}
        <span>Producto</span>
        <span className="text-right">Antes, €</span>
        <span className="text-right">Ahora</span>
      </p>
      <ul aria-label={done ? "Últimos precios" : "Precios por poner"} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
        {done
          ? rows.map((row) => <PriceRow key={row.product_id} row={row} withCode={withCode} done shopConfirmed={shopConfirmed} />)
          : shown.map(({ row, added }) => (
              <PriceRow
                key={row.product_id}
                row={row}
                withCode={withCode}
                added={added}
                changed={changedFrom(draft, row)}
                done={isTicked(draft, row)}
                shopConfirmed={shopConfirmed}
                onToggle={() => {
                  setAsked(null);
                  save(toggleTick(draft, row));
                }}
              />
            ))}
      </ul>
    </div>
  );

  const words = doubt && still ? doubtWords(doubt, still.length) : null;
  return (
    <>
      <StepFrame
        wide
        act={
          waiting.length > 0 ? (
            <ActColumn
              screen={words ? "question" : "list"}
              action={words ? undefined : { label: DONE_KEY, onPress: pressDone }}
            >
              {words && still ? (
                <AskPanel
                  question={words.question}
                  answers={[
                    { label: "Volver a la lista", onPress: () => setAsked(null) },
                    { label: words.yes, onPress: () => void send(still.map((o) => o.row)) },
                  ]}
                />
              ) : (
                // On a phone the column is a bar under the list: only the count stays.
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-2 text-lg max-lg:hidden">
                    {HOW_TO.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                    {hasOffer && <p className="text-base text-ink-muted">{OFFER_HOW_TO}</p>}
                  </div>
                  <p role="status" className="num font-semibold">
                    {tickedLine(ticked, waiting.length)}
                  </p>
                </div>
              )}
            </ActColumn>
          ) : undefined
        }
      >
        <div className="mx-auto flex w-full max-w-[55rem] flex-col gap-4 lg:mx-0">
          {head}
          {waiting.length > 0 && <p className="text-lg lg:hidden">{HOW_TO.join(" ")}</p>}
          {table}
        </div>
      </StepFrame>
      <Toast text={toast} onDismiss={clearToast} placement="bottom" />
    </>
  );
}
