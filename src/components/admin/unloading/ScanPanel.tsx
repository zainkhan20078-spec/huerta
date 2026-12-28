"use client";

import { Camera, ClipboardPlus, FileScan } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useTransition, type ChangeEvent } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { assignableDrafts } from "@/lib/admin/drafts";
import type { DraftLineDto } from "@/lib/admin/types";
import { cn } from "@/lib/cn";
import { useFeatures } from "@/lib/features/client";
import type { Shop } from "@/lib/shops";
import { AssignShopModal } from "./AssignShopModal";
import { CrateScanNotice, InvoiceScanNotice } from "./ScanNotices";
import { useCrateScan } from "./useCrateScan";
import { useInvoiceScan } from "./useInvoiceScan";

export interface ScanPanelProps {
  /** Every line that can receive crates: drafts first, then open published lines. */
  lines: readonly DraftLineDto[];
  shops: readonly Shop[];
  /** Nothing to publish yet: the scans are the screen's main actions (green). */
  primary: boolean;
  onAddManual: () => void;
  /** A crate scan was unloaded: the parent shows `message` as a toast. */
  onDone: (message: string) => void;
}

/**
 * The ways goods come in: "Scan Facturas" (AI reads the invoices into draft lines),
 * "Scan Crates (Descarga)" (AI counts the crates, then AssignShopModal records the
 * unloading) and "+ Add Manual Item". Owns both scan pipelines and their notices.
 */
export function ScanPanel({ lines, shops, primary, onAddManual, onDone }: ScanPanelProps) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const refresh = useCallback(() => startRefresh(() => router.refresh()), [router]);
  const invoiceScan = useInvoiceScan(refresh);
  const crateScan = useCrateScan();
  const on = useFeatures();
  const invoiceOn = on("invoice_scan");
  const crateOn = on("crate_scan");
  const manualOn = on("manual_items");
  const invoiceInputRef = useRef<HTMLInputElement>(null);
  const crateInputRef = useRef<HTMLInputElement>(null);

  const openCamera = () => crateInputRef.current?.click();

  const onInvoiceFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : [];
    e.currentTarget.value = ""; // allow picking the same files again
    if (files.length > 0) void invoiceScan.scan(files);
  };

  const onCratePhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (file) void crateScan.scan(file, assignableDrafts(lines).map((d) => d.invoice_line_id));
  };

  const retakePhoto = () => {
    // Unmount the AssignShopModal <dialog> first: while a modal dialog is open the
    // rest of the page (including the hidden camera input) is inert.
    flushSync(() => crateScan.reset());
    openCamera();
  };

  const scanBusy = invoiceScan.busy || crateScan.busy;
  const variant = primary ? "primary" : "secondary";
  const iconClass = cn("size-7", !primary && "text-primary");

  return (
    <>
      {/* Hidden pickers: opened from the big buttons (camera or gallery on phones). */}
      <input ref={invoiceInputRef} type="file" accept="image/*,application/pdf" multiple className="sr-only" tabIndex={-1} aria-hidden onChange={onInvoiceFiles} />
      <input ref={crateInputRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={onCratePhoto} />

      <section aria-label="Escanear" className="flex flex-col gap-3">
        <div className={cn("grid grid-cols-1 gap-3", invoiceOn && crateOn && "sm:grid-cols-2")}>
          {invoiceOn && (
            <Button
              variant={variant}
              size="xl"
              icon={<FileScan className={iconClass} aria-hidden />}
              loading={invoiceScan.busy}
              disabled={scanBusy}
              onClick={() => invoiceInputRef.current?.click()}
            >
              Scan Facturas
            </Button>
          )}
          {crateOn && (
            <Button variant={variant} size="xl" icon={<Camera className={iconClass} aria-hidden />} loading={crateScan.busy} disabled={scanBusy} onClick={openCamera}>
              Scan Crates (Descarga)
            </Button>
          )}
        </div>
        {manualOn && (
          <Button variant="secondary" size="lg" fullWidth icon={<ClipboardPlus className="size-6" aria-hidden />} onClick={onAddManual}>
            + Add Manual Item
          </Button>
        )}
        {!invoiceOn && !crateOn && !manualOn && <Notice tone="info">Escanear y añadir a mano están apagados. Actívalos en «Funciones».</Notice>}
      </section>

      <InvoiceScanNotice state={invoiceScan.state} onClose={invoiceScan.reset} />
      <CrateScanNotice state={crateScan.state} onClose={crateScan.reset} onRetake={retakePhoto} />

      {crateScan.state.status === "ready" && (
        <AssignShopModal
          key={crateScan.state.key}
          analysis={crateScan.state.analysis}
          photoUrl={crateScan.state.photoUrl}
          lines={lines}
          shops={shops}
          onClose={crateScan.reset}
          onRetake={retakePhoto}
          onDone={(message) => {
            crateScan.reset();
            onDone(message);
          }}
        />
      )}
    </>
  );
}
