"use client";

import { useMemo, useState } from "react";
import { Toast, TOAST_MS } from "@/components/ui/Toast";
import { useTransient } from "@/hooks/useTransient";
import { computePublishSummary } from "@/lib/admin/publish-summary";
import type { DraftWorkspaceDto } from "@/lib/admin/types";
import { cn } from "@/lib/cn";
import { useFeature } from "@/lib/features/client";
import { CorrectUnloadingModal } from "./CorrectUnloadingModal";
import { CostModal } from "./CostModal";
import { DraftList } from "./DraftList";
import { ManualItemModal } from "./ManualItemModal";
import { OpenPublishedList } from "./OpenPublishedList";
import { PublishBar } from "./PublishBar";
import { PublishConfirmModal } from "./PublishConfirmModal";
import { UnloadingHead } from "./UnloadingHead";
import { useDraftPriceEdits } from "./useDraftPriceEdits";

/** The one modal of the workspace that is open (the crate scan's AssignShopModal lives in UnloadingHead). */
type OpenModal = { kind: "manual" } | { kind: "publish" } | { kind: "correct"; invoiceLineId: string } | { kind: "sum"; invoiceLineId: string } | null;

/**
 * /admin/unloading client root (§S3): scan facturas and crates, review and edit prices,
 * add manual items, publish. It only lays the parts out; each modal runs its own
 * mutation and reports success here as one toast, except "Corregir", which stays open and
 * confirms each deletion inside the dialog. `openPublished` lines can still be
 * unloaded (crate scan) but are neither price cards nor part of the publish summary.
 */
export function UnloadingWorkspace({ drafts, openPublished, shops, products }: DraftWorkspaceDto) {
  const crateScanOn = useFeature("crate_scan");
  const { resolved, setPricing, setPromo, setIva } = useDraftPriceEdits(drafts);
  const summary = useMemo(() => computePublishSummary(resolved), [resolved]);
  /** Every line that can receive crates: drafts first, then open published lines. */
  const unloadable = useMemo(() => [...drafts, ...openPublished], [drafts, openPublished]);

  const [toast, showToast, clearToast] = useTransient<string>(TOAST_MS);
  const [modal, setModal] = useState<OpenModal>(null);
  const close = () => setModal(null);
  const closeWith = (message: string) => {
    setModal(null);
    showToast(message);
  };

  const correctLine = modal?.kind === "correct" ? drafts.find((d) => d.invoice_line_id === modal.invoiceLineId) : undefined;
  const summed = modal?.kind === "sum" ? resolved.find((d) => d.line.invoice_line_id === modal.invoiceLineId) : undefined;

  return (
    <div className={cn("flex flex-col gap-8", drafts.length > 0 && "pb-24")}>
      <Toast text={toast} onDismiss={clearToast} placement="owner" />

      <UnloadingHead lines={unloadable} shops={shops} hasDrafts={drafts.length > 0} onAddManual={() => setModal({ kind: "manual" })} onDone={showToast} />

      {drafts.length > 0 && (
        <DraftList
          drafts={resolved}
          shops={shops}
          onIva={setIva}
          onOpen={(invoiceLineId) => setModal({ kind: "sum", invoiceLineId })}
          onPricingChange={setPricing}
          onPromoChange={setPromo}
          onCorrect={(invoiceLineId) => setModal({ kind: "correct", invoiceLineId })}
        />
      )}

      {crateScanOn && openPublished.length > 0 && <OpenPublishedList lines={openPublished} shops={shops} />}

      {drafts.length > 0 && <PublishBar summary={summary} onOpen={() => setModal({ kind: "publish" })} />}

      {modal?.kind === "manual" && <ManualItemModal shops={shops} products={products} onClose={close} onDone={closeWith} />}
      {summed && <CostModal draft={summed} onIva={(rate) => setIva(summed.line.product_id, rate)} onClose={close} />}
      {modal?.kind === "publish" && <PublishConfirmModal summary={summary} drafts={drafts} shops={shops} onClose={close} onDone={closeWith} />}
      {correctLine && <CorrectUnloadingModal line={correctLine} shops={shops} onClose={close} />}
    </div>
  );
}
