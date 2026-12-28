"use client";

import { useMemo, useState } from "react";
import { Toast } from "@/components/ui/Toast";
import { useTransient } from "@/hooks/useTransient";
import { computePublishSummary } from "@/lib/admin/publish-summary";
import type { DraftWorkspaceDto } from "@/lib/admin/types";
import { useFeature } from "@/lib/features/client";
import { CorrectUnloadingModal } from "./CorrectUnloadingModal";
import { DraftReviewList } from "./DraftReviewList";
import { ManualItemModal } from "./ManualItemModal";
import { OpenPublishedList } from "./OpenPublishedList";
import { PublishBar } from "./PublishBar";
import { PublishConfirmModal } from "./PublishConfirmModal";
import { ScanPanel } from "./ScanPanel";
import { useDraftPriceEdits } from "./useDraftPriceEdits";

/** The one modal of the workspace that is open (the crate scan's AssignShopModal lives in ScanPanel). */
type OpenModal = { kind: "manual" } | { kind: "publish" } | { kind: "correct"; invoiceLineId: string } | null;

const TOAST_MS = 3_500;

/**
 * /admin/unloading client root (§S3): scan facturas and crates, review and edit prices,
 * add manual items, publish. It only lays the parts out; each modal runs its own
 * mutation and reports success here as one toast, except "Corregir", which stays open and
 * confirms each deletion inside the dialog. `openPublished` lines can still be
 * unloaded (crate scan) but are neither price cards nor part of the publish summary.
 */
export function UnloadingWorkspace({ drafts, openPublished, shops }: DraftWorkspaceDto) {
  const crateScanOn = useFeature("crate_scan");
  const { resolved, setPricing, setPromo } = useDraftPriceEdits(drafts);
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

  return (
    <div className="flex flex-col gap-6 pb-44">
      <Toast text={toast} onDismiss={clearToast} placement="below-header" />

      <ScanPanel lines={unloadable} shops={shops} primary={drafts.length === 0} onAddManual={() => setModal({ kind: "manual" })} onDone={showToast} />

      {crateScanOn && openPublished.length > 0 && <OpenPublishedList lines={openPublished} shops={shops} />}

      <DraftReviewList
        drafts={resolved}
        shops={shops}
        hasOpenPublished={crateScanOn && openPublished.length > 0}
        onPricingChange={setPricing}
        onPromoChange={setPromo}
        onCorrect={(invoiceLineId) => setModal({ kind: "correct", invoiceLineId })}
      />

      {drafts.length > 0 && <PublishBar count={drafts.length} blocked={summary.blocked.length} onOpen={() => setModal({ kind: "publish" })} />}

      {modal?.kind === "manual" && <ManualItemModal shops={shops} onClose={close} onDone={closeWith} />}
      {modal?.kind === "publish" && <PublishConfirmModal summary={summary} drafts={drafts} shops={shops} onClose={close} onDone={closeWith} />}
      {correctLine && <CorrectUnloadingModal line={correctLine} shops={shops} onClose={close} />}
    </div>
  );
}
