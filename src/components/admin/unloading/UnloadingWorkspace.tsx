"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, useTransition } from "react";
import { Notice } from "@/components/ui/Notice";
import { Toast, TOAST_MS } from "@/components/ui/Toast";
import { useTransient } from "@/hooks/useTransient";
import { computePublishSummary } from "@/lib/admin/publish-summary";
import type { ScalePriceStatus } from "@/lib/closing/types";
import type { DraftWorkspaceDto } from "@/lib/admin/types";
import { cn } from "@/lib/cn";
import { useFeature } from "@/lib/features/client";
import { FEATURES } from "@/lib/features/registry";
import { CorrectUnloadingModal } from "./CorrectUnloadingModal";
import { CostModal } from "./CostModal";
import { LeftoverList } from "./LeftoverList";
import { LeftoverModal } from "./LeftoverModal";
import { OfferMinModal } from "./OfferMinModal";
import { SoldByModal } from "./SoldByModal";
import { formatInt } from "@/lib/money";
import { splitLeftovers } from "@/lib/admin/leftovers";
import { madridToday } from "@/lib/time";
import { DraftList } from "./DraftList";
import { ManualItemModal } from "./ManualItemModal";
import { PriceChangeModal, type ChangedProduct } from "../products/PriceChangeModal";
import { OpenPublishedList } from "./OpenPublishedList";
import { PublishBar } from "./PublishBar";
import { PublishConfirmModal } from "./PublishConfirmModal";
import { ScalePriceLists } from "./ScalePriceLists";
import { UnloadingHead } from "./UnloadingHead";
import { useDraftPriceEdits } from "./useDraftPriceEdits";

/** The one modal of the workspace that is open (the crate scan's AssignShopModal lives in UnloadingHead). */
type OpenModal = { kind: "manual" } | { kind: "publish" } | { kind: "correct"; invoiceLineId: string } | { kind: "sum"; invoiceLineId: string } | { kind: "leftover"; invoiceLineId: string } | { kind: "price" } | { kind: "terms"; invoiceLineId: string } | { kind: "soldBy"; invoiceLineId: string } | null;

/** Longer than any page takes to come: after it a list that never came does not hold the key for ever. */
const LIST_MS = 30_000;

/**
 * /admin/unloading client root (§S3): scan facturas and crates, review and edit prices,
 * add manual items, publish. It only lays the parts out; each modal runs its own
 * mutation and reports success here as one toast, except "Corregir", which stays open and
 * confirms each deletion inside the dialog. `openPublished` lines can still be
 * unloaded (crate scan) but are neither price cards nor part of the publish summary.
 */
export function UnloadingWorkspace({ drafts: allDrafts, openPublished: allOpen, shops, products, cleared, cratesEverScanned, scalePrices }: DraftWorkspaceDto & { scalePrices?: { statuses: ScalePriceStatus | null; now: string } }) {
  // "Ya tienen precio en las tiendas" is not true of a shop that still has to key it into its scale.
  const onScales = (scalePrices?.statuses ?? []).length > 0;
  const crateScanOn = useFeature("crate_scan");
  const purchaseCheck = useFeature("purchase_check");
  // With packaged goods off their lines wait, unseen.
  const packaged = useFeature("packaged_goods");
  const drafts = useMemo(() => (packaged ? allDrafts : allDrafts.filter((d) => !d.unit)), [packaged, allDrafts]);
  const openPublished = useMemo(() => (packaged ? allOpen : allOpen.filter((d) => !d.unit)), [packaged, allOpen]);
  const hidden = allDrafts.length - drafts.length;
  // Without the list of leftovers every open line is in the one table, as before.
  const open = useMemo(() => (purchaseCheck ? splitLeftovers(openPublished, madridToday()) : { today: openPublished, old: [] }), [purchaseCheck, openPublished]);
  const { resolved, setPricing, setPromo, setIva, setUnitTerms } = useDraftPriceEdits(drafts);
  const summary = useMemo(() => computePublishSummary(resolved), [resolved]);
  /** Every line that can receive crates: drafts first, then open published lines. */
  const unloadable = useMemo(() => [...drafts, ...openPublished], [drafts, openPublished]);

  const [toast, showToast, clearToast] = useTransient<string>(TOAST_MS);
  const [modal, setModal] = useState<OpenModal>(null);
  // What he has just changed, until the page arrives with it: a form opened within that second must not start from the old price.
  const [changed, setChanged] = useState<{ of: typeof products; rows: ChangedProduct[] }>({ of: products, rows: [] });
  const book = changed.of === products ? changed.rows.reduce((list, one) => list.map((p) => (p.product_id === one.product_id ? { ...p, ...one } : p)), products) : products;
  // Said until the next publication: a toast is gone before it is read.
  const [unpublished, setUnpublished] = useState<readonly string[]>([]);
  // A form closes when its line is stored, and the list with it comes a moment later, on a slow line seconds. Until then
  // "Publicar" would publish the list of before and leave the new line behind, so the key waits for it.
  const [added, setAdded] = useTransient<{ id: string; name: string }>(LIST_MS);
  const arriving = added !== null && ![...allDrafts, ...allOpen].some((d) => d.invoice_line_id === added.id) ? added.name : null;
  // An invoice that was read brings its lines the same way.
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const refresh = useCallback(() => startRefresh(() => router.refresh()), [router]);
  const close = () => setModal(null);
  const closeWith = (message: string) => {
    setModal(null);
    showToast(message);
  };

  const correctLine = modal?.kind === "correct" ? drafts.find((d) => d.invoice_line_id === modal.invoiceLineId) : undefined;
  const summed = modal?.kind === "sum" ? resolved.find((d) => d.line.invoice_line_id === modal.invoiceLineId) : undefined;
  const termsDraft = modal?.kind === "terms" ? resolved.find((d) => d.line.invoice_line_id === modal.invoiceLineId) : undefined;
  const soldByLine = modal?.kind === "soldBy" ? drafts.find((d) => d.invoice_line_id === modal.invoiceLineId) : undefined;
  const leftover = modal?.kind === "leftover" ? openPublished.find((d) => d.invoice_line_id === modal.invoiceLineId) : undefined;
  const pick = (invoiceLineId: string) => setModal({ kind: "leftover", invoiceLineId });

  return (
    <div className={cn("flex flex-col gap-8", drafts.length > 0 && "pb-24")}>
      <Toast text={toast} onDismiss={clearToast} placement="owner" />

      <UnloadingHead refresh={refresh} lines={unloadable} shops={shops} hasDrafts={drafts.length > 0} waiting={drafts.length + open.today.length} onAddManual={() => setModal({ kind: "manual" })} onChangePrice={() => setModal({ kind: "price" })} onDone={showToast} />

      {unpublished.length > 0 && (
        <div className="max-w-[40rem]">
          <Notice tone="warn" title="Sin publicar: revisa el precio y publica otra vez">
            <ul className="num mt-1">
              {unpublished.map((words) => (
                <li key={words}>{words}</li>
              ))}
            </ul>
          </Notice>
        </div>
      )}

      {hidden > 0 && (
        <div className="max-w-[40rem]">
          <Notice tone="warn">
            <p className="num">
              {formatInt(hidden)} {hidden === 1 ? "envasado espera" : "envasados esperan"}: enciende «{FEATURES.packaged_goods.name}» en Funciones.
            </p>
          </Notice>
        </div>
      )}

      {drafts.length > 0 && (
        <DraftList
          drafts={resolved}
          shops={shops}
          onIva={setIva}
          onOpen={(invoiceLineId) => setModal({ kind: "sum", invoiceLineId })}
          onPricingChange={setPricing}
          onPromoChange={setPromo}
          onCorrect={(invoiceLineId) => setModal({ kind: "correct", invoiceLineId })}
          onUnitsPerCase={(invoiceLineId, unitsPerCase) => setUnitTerms(invoiceLineId, { unitsPerCase })}
          onTerms={(invoiceLineId) => setModal({ kind: "terms", invoiceLineId })}
          onSoldBy={(invoiceLineId) => setModal({ kind: "soldBy", invoiceLineId })}
        />
      )}

      {scalePrices && <ScalePriceLists {...scalePrices} shops={shops} onCopied={showToast} />}

      {crateScanOn && open.today.length > 0 && <OpenPublishedList onScales={onScales} lines={open.today} shops={shops} onPick={purchaseCheck ? pick : undefined} />}
      {crateScanOn && purchaseCheck && (open.old.length > 0 || cleared.length > 0) && (
        <LeftoverList lines={open.old} cleared={cleared} canOpen={cratesEverScanned} onPick={pick} onDone={showToast} />
      )}

      {drafts.length > 0 && <PublishBar summary={summary} shops={shops} arriving={arriving} waiting={arriving !== null || refreshing} onOpen={() => setModal({ kind: "publish" })} />}

      {modal?.kind === "manual" && <ManualItemModal shops={shops} products={book} onClose={close} onDone={(line) => {
            setAdded(line);
            closeWith(`${line.name} añadido`);
          }} />}
      {summed && (
        <CostModal
          draft={summed}
          onIva={(rate) => setIva(summed.line.product_id, rate)}
          onClose={close}
          onSoldBy={packaged && !summed.line.product_is_active ? () => setModal({ kind: "soldBy", invoiceLineId: summed.line.invoice_line_id }) : undefined}
        />
      )}
      {termsDraft && (
        <OfferMinModal
          draft={termsDraft}
          onClose={close}
          onSave={(terms) => {
            setUnitTerms(termsDraft.line.invoice_line_id, terms);
            close();
          }}
        />
      )}
      {soldByLine && <SoldByModal line={soldByLine} onClose={close} onDone={closeWith} />}
      {modal?.kind === "publish" && (
        <PublishConfirmModal
          summary={summary}
          drafts={drafts}
          shops={shops}
          onClose={close}
          onDone={(message, changed) => {
            setUnpublished(changed);
            closeWith(message);
          }}
        />
      )}
      {modal?.kind === "price" && (
        <PriceChangeModal
          products={book}
          shops={shops}
          waiting={drafts}
          onClose={close}
          onDone={(message, one) => {
            setChanged((now) => ({ of: products, rows: [...(now.of === products ? now.rows : []), one] }));
            closeWith(message);
          }}
        />
      )}
      {leftover && <LeftoverModal line={leftover} shops={shops} onClose={close} onDone={closeWith} />}
      {correctLine && <CorrectUnloadingModal line={correctLine} shops={shops} onClose={close} />}
    </div>
  );
}
