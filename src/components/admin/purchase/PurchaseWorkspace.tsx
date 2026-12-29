"use client";

import { Download, Printer } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Toast, TOAST_MS } from "@/components/ui/Toast";
import { keepTogether } from "@/lib/admin/figures";
import { downloadTextFile } from "@/lib/client/download";
import { purchaseCsv, purchaseFileName } from "@/lib/purchase/csv";
import type { OrderData, Switches } from "@/lib/purchase/order";
import { changedNotice, hasFigures, keptToast, NOTHING_YET, orderSmallPrint, ownCountedCaption, savedSentence, whoseSentence } from "@/lib/purchase/order-words";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { countOf, purchaseGroups, type PurchaseList } from "@/lib/purchase/view";
import { basisSentence, countedCaption, coverSentences, dateLine, NOTHING_TO_BUY, NOTHING_TO_GO_BY, orderSum, purchaseTitle, purchaseWarnings, statusSentence } from "@/lib/purchase/words";
import { addDays } from "@/lib/time";
import { RefreshButton } from "../RefreshButton";
import { ScreenHead } from "../ScreenHead";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";
import { SearchField } from "../SearchField";
import { CountedDays } from "./CountedDays";
import { DoubtfulCounts } from "./CountSums";
import { MarketList } from "./MarketList";
import { MoneyKey } from "./MoneyKey";
import { NowAndThen } from "./UsualModal";
import { KeepKey, RemoveKey } from "./OrderKeys";
import { Deaf } from "./OwnSum";
import { OrderSum } from "./OrderSum";
import { PrintSheet } from "./PrintSheet";
import { ProductSum } from "./ProductSum";
import { PurchaseDayKey } from "./PurchaseDayKey";
import { PurchaseTable } from "./PurchaseTable";
import { PurchaseWarnings } from "./PurchaseWarnings";
import { SaveStatus } from "./SaveStatus";
import { useOrder } from "./useOrder";
import { useRenew, useToday } from "./useToday";

/** From lg the chosen product's sum stands beside the table; below, it opens over it. */
const BESIDE = "(min-width: 64rem)";

/**
 * How much to buy of each product. From sm up a table with the order as a sum over it; on a
 * phone the list to take to the market; on paper one A4 page.
 */
export function PurchaseWorkspace({
  view: calculation,
  data = null,
  switches = { writing: false, money: false },
  problem,
  demo,
  dayClose = null,
  skipped = null,
  priceChange = false,
}: {
  /** "Cambiar un precio" is on: a minimum can be set from there. */
  priceChange?: boolean;
  view: PurchaseView;
  data?: OrderData | null;
  switches?: Switches;
  problem: string | null;
  demo: boolean;
  dayClose?: string | null;
  /** Why the list is not for tomorrow (skippedToSentence). */
  skipped?: string | null;
}) {
  const ordered = useOrder(calculation, data, switches);
  // The calculation with his order over it; with both switches off, the calculation itself.
  const view = ordered.view;
  const { rows, order } = view;
  const today = useToday(view.today);
  const [toast, setToast] = useState<string | null>(null);
  const [list, setList] = useState<PurchaseList>("order");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);

  const groups = purchaseGroups(rows, { list, query: useDeferredValue(query) });
  const shown = groups.flatMap((g) => g.rows);
  // The first row until one is chosen, and again when the chosen one is filtered out.
  const selected = shown.find((r) => r.id === chosen) ?? shown[0];
  const inDialog = rows.find((r) => r.id === opened);
  useRenew(view.asOf, order !== undefined, inDialog !== undefined);
  const figures = hasFigures(view);
  const changed = order ? changedNotice(order.marked) : null;
  const whose = order ? whoseSentence(order, today) : null;
  const searching = query.trim() !== "";
  const emptyText =
    searching ? "Ningún producto con ese nombre." : !figures ? NOTHING_YET : rows.length === 0 ? NOTHING_TO_GO_BY : list === "order" ? NOTHING_TO_BUY : "Ningún producto cambia.";
  const status = statusSentence(view);
  // With his order or its money, what a shop without sales rests on goes to the small print: the amber box is for what he can put right.
  const gapNotes = order ? purchaseWarnings(view, dayClose).filter((w) => !w.link && (view.gaps.noSales ? w.text.startsWith("Sin ventas") : view.gaps.onUsual.some((shop) => w.text.includes(shop.replace(/^Tienda /, ""))))) : [];
  const warnings = [...(problem === null ? [] : [{ text: problem }]), ...purchaseWarnings(view, dayClose).filter((w) => !gapNotes.some((g) => g.text === w.text))];
  const smallPrint = order
    ? [...(view.gaps.nothingKnown || status === null || order.allMine ? [] : [status]), ...gapNotes.map((g) => g.text), ...orderSmallPrint(view)]
    : coverSentences(view);
  const caption = order ? ownCountedCaption(view) : countedCaption(view);
  const keep = () => {
    if (!order) return;
    ordered.keep();
    setToast(keptToast(order));
    setTimeout(() => setToast(null), TOAST_MS);
  };
  const close = () => {
    setOpened(null);
    ordered.send();
  };
  const english = order?.writing ? SCREENS_IN_ENGLISH.purchaseOrder : view.day === addDays(view.today, 1) ? SCREENS_IN_ENGLISH.purchase : SCREENS_IN_ENGLISH.purchaseOtherDay;

  const select = (row: PurchaseRow) => {
    setChosen(row.id);
    if (!window.matchMedia(BESIDE).matches) setOpened(row.id);
  };
  const csv = (
    <Button
      size="lg"
      aria-label="Descargar la lista en CSV"
      icon={<Download className="size-6" aria-hidden />}
      disabled={shown.length === 0}
      onClick={() => downloadTextFile(purchaseFileName(view.day, shown.length !== rows.length), purchaseCsv(shown, { adjusted: view.adjusted, view }))}
    >
      CSV
    </Button>
  );
  const print = (
    <Button size="lg" icon={<Printer className="size-6" aria-hidden />} onClick={() => window.print()}>
      Imprimir
    </Button>
  );

  return (
    <>
      <div className="max-sm:hidden print:hidden">
        <ScreenHead
          title={purchaseTitle(view.day, today)}
          lead={
            <p className="num text-ink-muted">
              <span className="block">{keepTogether(`${dateLine(view.day)}. ${basisSentence(view)}`)}</span>
              {skipped !== null && <span className="block font-semibold text-ink">{keepTogether(skipped)}</span>}
              {!order && status !== null && <span className="block">{keepTogether(status)}</span>}
              {/* One line, there from the start: the first tap must not move the keys under the finger. */}
              {order && (
                <span className="flex min-h-6 flex-wrap items-center gap-x-3">
                  {whose !== null && <span className="font-semibold text-ink">{whose}</span>}
                  {changed !== null && <span className="rounded-tag bg-warn-soft px-2 font-semibold text-warn-ink">{changed}</span>}
                  <span className="text-sm">{ordered.pending === 0 ? savedSentence(order.updatedAt) : ordered.save.kind === "saving" || ordered.save.kind === "idle" ? "Guardando" : null}</span>
                </span>
              )}
            </p>
          }
          english={english}
          keys={
            <>
              <PurchaseDayKey view={view} />
              <RefreshButton offlineText={order ? "Sin conexión. Esta lista sigue aquí." : undefined} />
              {print}
            </>
          }
        />
        {order && <SaveStatus ordered={ordered} />}
        {/* What can be put right, side by side where there is room: one above the other, both push the order off the screen. */}
        <div className="flex flex-wrap items-start gap-x-3 empty:hidden *:flex-1 *:basis-96">
          <PurchaseWarnings warnings={warnings} className="mt-3" />
          <DoubtfulCounts view={view} />
        </div>
        {rows.length > 0 && (
          <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3 min-[68.75rem]:gap-x-10">
            {figures && <OrderSum sum={orderSum(rows, view.day)} />}
            {order?.money && figures && <MoneyKey order={order} onBudget={ordered.setBudget} />}
            <CountedDays days={view.countedDays} bought={view.day} today={today} caption={caption} className="max-w-[30rem] min-w-[23rem] flex-1" />
          </div>
        )}
        <div className="mt-3 mb-3 flex flex-wrap items-center gap-3">
          <SegmentedControl
            label="Qué productos"
            value={list}
            onChange={setList}
            options={[
              { value: "order", label: `Lista ${countOf(rows, "order")}` },
              { value: "changes", label: `Cambios ${countOf(rows, "changes")}` },
              { value: "all", label: `Todos ${rows.length}` },
              ...(order && (order.marked.length > 0 || list === "review") ? [{ value: "review" as const, label: `Por revisar ${order.marked.length}` }] : []),
            ]}
          />
          <SearchField label="Buscar producto" value={query} onValueChange={setQuery} className="min-w-52 flex-1 md:max-w-80" />
          <div className="ml-auto flex flex-wrap gap-3">
            {csv}
            {order && <KeepKey order={order} onKeep={keep} />}
          </div>
        </div>
        {selected === undefined ? (
          <p className="py-6 text-ink-muted">{emptyText}</p>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] min-[72rem]:grid-cols-[minmax(0,1fr)_24.5rem]">
            {/* What is not needed is in the other lists: here the change would be a part of the one in the sum above. */}
            <PurchaseTable view={view} groups={groups} changeTotal={list !== "order" || searching} selected={selected.id} onSelect={select} />
            {/* On a low screen the sum scrolls by itself: focusable, so that the keyboard can scroll it too. */}
            <aside
              tabIndex={0}
              aria-labelledby="chosen-product"
              className="sticky top-[calc(var(--demo-strip,0px)+0.75rem)] max-h-[calc(100dvh-var(--demo-strip,0px)-1.5rem)] overflow-y-auto rounded-card border border-line bg-surface max-lg:hidden"
            >
              <ProductSum row={selected} view={view} title={{ id: "chosen-product" }} onWrite={ordered.write} />
            </aside>
          </div>
        )}
        {(view.noMinimum ?? 0) > 0 && (
          <p className="num mt-3">
            {view.noMinimum === 1 ? "1 envasado no tiene mínimo" : `${view.noMinimum} envasados no tienen mínimo`}: aquí no se avisa de {view.noMinimum === 1 ? "él" : "ellos"}.{" "}
            {priceChange && (
              <Link href="/admin/unloading" className="inline-flex min-h-16 items-center font-semibold underline underline-offset-4">
                Ponerlo
              </Link>
            )}
          </p>
        )}
        {order?.writing && <NowAndThen view={view} onOpen={select} />}
        {order && (
          <div className="mt-4">
            <RemoveKey order={order} onRemove={ordered.removeMine} />
          </div>
        )}
        <p className="num mt-3 max-w-[40rem] text-sm text-ink-muted">{keepTogether(smallPrint.join(" "))}</p>
      </div>

      <MarketList
        view={view}
        rows={rows}
        english={english}
        today={today}
        caption={caption}
        waiting={ordered.pending > 0}
        head={
          order && (
            <>
              {order.money && figures && <MoneyKey order={order} onBudget={ordered.setBudget} className="mt-2 w-full flex-row! flex-wrap items-center! justify-start! gap-x-3" />}
              <SaveStatus ordered={ordered} />
            </>
          )
        }
        keys={
          order && (
            <>
              <KeepKey order={order} onKeep={keep} />
              <RemoveKey order={order} onRemove={ordered.removeMine} />
            </>
          )
        }
        notices={
          <>
            {skipped !== null && <p className="font-semibold">{skipped}</p>}
            {whose !== null && <p className="font-semibold">{whose}</p>}
            {changed !== null && <p className="w-fit rounded-tag bg-warn-soft px-2 font-semibold text-warn-ink">{changed}</p>}
            {!figures && <p>{NOTHING_YET}</p>}
            {view.gaps.nothingKnown && <p>{status}</p>}
            <PurchaseWarnings warnings={warnings} />
            <DoubtfulCounts view={view} />
          </>
        }
        tools={
          <>
            <div className="flex flex-wrap gap-3">
              <PurchaseDayKey view={view} />
              <RefreshButton offlineText={order ? "Sin conexión. Esta lista sigue aquí." : undefined} />
              {csv}
              {print}
            </div>
            <p className="text-sm text-ink-muted">{keepTogether([basisSentence(view), ...(order ? smallPrint : [...(view.gaps.nothingKnown || status === null ? [] : [status]), ...coverSentences(view)])].join(" "))}</p>
          </>
        }
        onOpen={(row) => setOpened(row.id)}
      />

      <PrintSheet view={view} rows={rows} demo={demo} />

      {inDialog && (
        <Modal
          open
          onClose={close}
          title={inDialog.name}
          footer={
            <div className="sm:flex sm:justify-end">
              <Button size="lg" onClick={close} className="max-sm:w-full">
                {order?.writing ? "Listo" : "Cerrar"}
              </Button>
            </div>
          }
        >
          <div className="-mx-5 -my-4">
            {order?.writing ? (
              <Deaf>
                <ProductSum row={inDialog} view={view} onWrite={ordered.write} />
              </Deaf>
            ) : (
              <ProductSum row={inDialog} view={view} />
            )}
          </div>
        </Modal>
      )}
      {toast !== null && <Toast text={toast} onDismiss={() => setToast(null)} placement="owner" className="print:hidden" />}
    </>
  );
}
