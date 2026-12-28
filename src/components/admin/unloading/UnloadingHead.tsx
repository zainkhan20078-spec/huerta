"use client";

import { Camera, ClipboardPlus, FileScan, PencilLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useTransition, type ChangeEvent } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { assignableDrafts } from "@/lib/admin/drafts";
import { keepTogether } from "@/lib/admin/figures";
import type { DraftLineDto } from "@/lib/admin/types";
import { cn } from "@/lib/cn";
import { useFeatures } from "@/lib/features/client";

import type { Shop } from "@/lib/shops";
import { ScreenHead } from "../ScreenHead";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";
import { AssignShopModal } from "./AssignShopModal";
import { CrateScanNotice, InvoiceScanNotice } from "./ScanNotices";
import { useCrateScan } from "./useCrateScan";
import { useInvoiceScan } from "./useInvoiceScan";

export interface UnloadingHeadProps {
  /** Every line that can receive crates: drafts first, then open published lines. */
  lines: readonly DraftLineDto[];
  shops: readonly Shop[];
  /** Something waits to be published: that is the next step, and not another scan. */
  hasDrafts: boolean;
  /** Drafts and today's published lines still on the van: old leftovers do not count for the next step. */
  waiting: number;
  onAddManual: () => void;
  onChangePrice: () => void;
  /** A crate scan was unloaded: the parent shows `message` as a toast. */
  onDone: (message: string) => void;
}

/**
 * The top of the screen, with the ways goods come in: "Escanear facturas" (AI reads the invoices
 * into draft lines), "Escanear cajas" (AI counts the crates, then AssignShopModal records the
 * unloading) and "Añadir a mano". Owns both scan pipelines and their notices.
 */
export function UnloadingHead({ lines, shops, hasDrafts, waiting, onAddManual, onChangePrice, onDone }: UnloadingHeadProps) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const refresh = useCallback(() => startRefresh(() => router.refresh()), [router]);
  const invoiceScan = useInvoiceScan(refresh);
  const crateScan = useCrateScan();
  const on = useFeatures();
  const invoiceOn = on("invoice_scan");
  const crateOn = on("crate_scan");
  const manualOn = on("manual_items");
  const priceOn = on("direct_price");
  const keys = [invoiceOn, crateOn, manualOn, priceOn].filter(Boolean).length;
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
  // One green key: with nothing to publish, the goods that arrive (an invoice), or those still to unload.
  const next = hasDrafts ? null : invoiceOn && waiting === 0 ? "invoice" : crateOn && waiting > 0 ? "crates" : invoiceOn ? "invoice" : "manual";
  const variant = (key: "invoice" | "crates" | "manual") => (next === key ? "primary" : "secondary");

  return (
    <div className="flex flex-col gap-3">
      {/* Hidden pickers: opened from the big buttons (camera or gallery on phones). */}
      <input ref={invoiceInputRef} type="file" accept="image/*,application/pdf" multiple className="sr-only" tabIndex={-1} aria-hidden onChange={onInvoiceFiles} />
      <input ref={crateInputRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={onCratePhoto} />

      {/* From 1280 px the four keys fit beside the title; below that they go under it. */}
      <ScreenHead
        className="lg:max-xl:grid"
        title="Descarga y precios"
        lead={
          hasDrafts ? undefined : <p className="num text-ink-muted">
            {keepTogether(
              waiting > 0 ? "No hay productos por publicar." : "No hay productos pendientes. Escanea las facturas del proveedor o añade un producto a mano para empezar la descarga.",
            )}
          </p>
        }
        english={SCREENS_IN_ENGLISH.unloading}
        wideKeys={
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-3 xl:justify-end">
            {invoiceOn && (
              <Button
                variant={variant("invoice")}
                size="lg"
                icon={<FileScan className="size-6" aria-hidden />}
                loading={invoiceScan.busy}
                disabled={scanBusy}
                onClick={() => invoiceInputRef.current?.click()}
              >
                Escanear facturas
              </Button>
            )}
            {crateOn && (
              <Button variant={variant("crates")} size="lg" icon={<Camera className="size-6" aria-hidden />} loading={crateScan.busy} disabled={scanBusy} onClick={openCamera}>
                Escanear cajas
              </Button>
            )}
            {manualOn && (
              <Button variant={variant("manual")} size="lg" icon={<ClipboardPlus className="size-6" aria-hidden />} onClick={onAddManual} className={cn(keys % 2 === 1 && "max-sm:col-span-2")}>
                Añadir a mano
              </Button>
            )}
            {priceOn && (
              <Button size="lg" icon={<PencilLine className="size-6" aria-hidden />} onClick={onChangePrice} className={cn(keys % 2 === 1 && !manualOn && "max-sm:col-span-2")}>
                Cambiar un precio
              </Button>
            )}
          </div>
        }
      />
      {!invoiceOn && !crateOn && !manualOn && (
        <div className="max-w-[40rem]">
          <Notice tone="info">Escanear y añadir a mano están apagados. Actívalos en «Funciones».</Notice>
        </div>
      )}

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
    </div>
  );
}
