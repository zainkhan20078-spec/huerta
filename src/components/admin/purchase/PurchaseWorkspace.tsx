"use client";

import { Download, Printer } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { keepTogether } from "@/lib/admin/figures";
import { downloadTextFile } from "@/lib/client/download";
import { purchaseCsv, purchaseFileName } from "@/lib/purchase/csv";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { countOf, purchaseGroups, type PurchaseList } from "@/lib/purchase/view";
import { basisSentence, countedCaption, coverSentences, dateLine, NOTHING_TO_BUY, NOTHING_TO_GO_BY, orderSum, purchaseTitle, purchaseWarnings, statusSentence } from "@/lib/purchase/words";
import { addDays } from "@/lib/time";
import { RefreshButton } from "../RefreshButton";
import { ScreenHead } from "../ScreenHead";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";
import { SearchField } from "../SearchField";
import { CountedDays } from "./CountedDays";
import { MarketList } from "./MarketList";
import { OrderSum } from "./OrderSum";
import { PrintSheet } from "./PrintSheet";
import { ProductSum } from "./ProductSum";
import { PurchaseDayKey } from "./PurchaseDayKey";
import { PurchaseTable } from "./PurchaseTable";
import { PurchaseWarnings } from "./PurchaseWarnings";

/** From lg the chosen product's sum stands beside the table; below, it opens over it. */
const BESIDE = "(min-width: 64rem)";

/**
 * How much to buy of each product. From sm up a table with the order as a sum over it; on a
 * phone the list to take to the market; on paper one A4 page.
 */
export function PurchaseWorkspace({ view, problem, demo, dayClose = null }: { view: PurchaseView; problem: string | null; demo: boolean; dayClose?: string | null }) {
  const { rows } = view;
  const [list, setList] = useState<PurchaseList>("order");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);

  const groups = purchaseGroups(rows, { list, query: useDeferredValue(query) });
  const shown = groups.flatMap((g) => g.rows);
  // The first row until one is chosen, and again when the chosen one is filtered out.
  const selected = shown.find((r) => r.id === chosen) ?? shown[0];
  const inDialog = rows.find((r) => r.id === opened);
  const searching = query.trim() !== "";
  const emptyText =
    rows.length === 0 ? NOTHING_TO_GO_BY : searching ? "Ningún producto con ese nombre." : list === "order" ? NOTHING_TO_BUY : "Ningún producto cambia.";
  const warnings = [...(problem === null ? [] : [{ text: problem }]), ...purchaseWarnings(view, dayClose)];
  const status = statusSentence(view);
  const english = view.day === addDays(view.today, 1) ? SCREENS_IN_ENGLISH.purchase : SCREENS_IN_ENGLISH.purchaseOtherDay;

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
      onClick={() => downloadTextFile(purchaseFileName(view.day, shown.length !== rows.length), purchaseCsv(shown, { adjusted: view.adjusted }))}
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
          title={purchaseTitle(view.day, view.today)}
          lead={
            <p className="num text-ink-muted">
              <span className="block">{keepTogether(`${dateLine(view.day)}. ${basisSentence(view)}`)}</span>
              {status !== null && <span className="block">{keepTogether(status)}</span>}
            </p>
          }
          english={english}
          keys={
            <>
              <PurchaseDayKey view={view} />
              <RefreshButton />
              {print}
            </>
          }
        />
        <PurchaseWarnings warnings={warnings} className="mt-3" />
        {rows.length > 0 && (
          <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3 min-[68.75rem]:gap-x-10">
            <OrderSum sum={orderSum(rows, view.day)} />
            <CountedDays days={view.countedDays} bought={view.day} today={view.today} caption={countedCaption(view)} className="max-w-[30rem] min-w-[23rem] flex-1" />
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
            ]}
          />
          <SearchField label="Buscar producto" value={query} onValueChange={setQuery} className="min-w-52 flex-1 md:max-w-80" />
          <div className="ml-auto">{csv}</div>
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
              <ProductSum row={selected} view={view} title={{ id: "chosen-product" }} />
            </aside>
          </div>
        )}
        <p className="num mt-3 max-w-[40rem] text-sm text-ink-muted">{keepTogether(coverSentences(view).join(" "))}</p>
      </div>

      <MarketList
        view={view}
        rows={rows}
        english={english}
        notices={
          <>
            {view.gaps.nothingKnown && <p>{status}</p>}
            <PurchaseWarnings warnings={warnings} />
          </>
        }
        tools={
          <>
            <div className="flex flex-wrap gap-3">
              <PurchaseDayKey view={view} />
              <RefreshButton />
              {csv}
              {print}
            </div>
            <p className="text-sm text-ink-muted">{keepTogether([basisSentence(view), ...(view.gaps.nothingKnown || status === null ? [] : [status]), ...coverSentences(view)].join(" "))}</p>
          </>
        }
        onOpen={(row) => setOpened(row.id)}
      />

      <PrintSheet view={view} rows={rows} demo={demo} />

      {inDialog && (
        <Modal
          open
          onClose={() => setOpened(null)}
          title={inDialog.name}
          footer={
            <div className="sm:flex sm:justify-end">
              <Button size="lg" onClick={() => setOpened(null)} className="max-sm:w-full">
                Cerrar
              </Button>
            </div>
          }
        >
          <div className="-mx-5 -my-4">
            <ProductSum row={inDialog} view={view} />
          </div>
        </Modal>
      )}
    </>
  );
}
