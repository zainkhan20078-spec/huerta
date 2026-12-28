"use client";

import { ArrowLeft, Camera } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { confirmUnloading } from "@/app/admin/unloading/actions";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useMutation } from "@/hooks/useMutation";
import { autoMatchedLineId, initialCrateCount, remainingCrates } from "@/lib/admin/drafts";
import type { DraftLineDto } from "@/lib/admin/types";
import type { AnalyzeCratePhotoResponse, ShopId } from "@/lib/contracts";
import { CRATE_WORDS, formatCount, formatInt, formatPercent, roundHalfUp } from "@/lib/money";
import { shopName, type Shop } from "@/lib/shops";
import { CrateCountStep } from "./CrateCountStep";
import { ProductPickStep } from "./ProductPickStep";

export interface AssignShopModalProps {
  analysis: AnalyzeCratePhotoResponse;
  /** Object URL of the (compressed) photo; owned and revoked by the caller. */
  photoUrl: string;
  /** Every line that can receive crates: drafts and open (recently published) lines. */
  lines: readonly DraftLineDto[];
  shops: readonly Shop[];
  onClose: () => void;
  onRetake: () => void;
  /** Unloaded: the parent closes the modal and shows `message` as a toast. */
  onDone: (message: string) => void;
}

function CratePhotoSummary({ analysis, photoUrl }: { analysis: AnalyzeCratePhotoResponse; photoUrl: string }) {
  const facts = [
    ["Marca detectada", analysis.detected_crate_brand ?? "ninguna"],
    ["Producto visto", analysis.detected_produce ?? "no se reconoce"],
    ["Cajas contadas", formatInt(analysis.detected_crate_count)],
    ["Confianza", formatPercent(roundHalfUp(analysis.confidence_score * 100, 0))],
  ] as const;
  return (
    <div className="flex gap-3">
      <div className="relative aspect-[4/3] w-32 shrink-0 overflow-hidden rounded-card border border-line bg-canvas">
        <Image src={photoUrl} alt="Foto de las cajas" fill sizes="128px" unoptimized className="object-cover" />
      </div>
      <dl className="grid min-w-0 content-start gap-1 text-sm">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="inline font-semibold text-ink-muted">{label}: </dt>
            <dd className="num inline font-bold">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * After "Escanear cajas": confirm the product (ProductPickStep, when the AI is
 * unsure), then the crate count and the shop being unloaded at (CrateCountStep), which
 * runs confirmUnloading (record_unloading_event).
 */
export function AssignShopModal({ analysis, photoUrl, lines, shops, onClose, onRetake, onDone }: AssignShopModalProps) {
  const [lineId, setLineId] = useState<string | null>(() => autoMatchedLineId(analysis, lines));
  const [crates, setCrates] = useState<number>(() => {
    const line = lines.find((d) => d.invoice_line_id === autoMatchedLineId(analysis, lines));
    return line ? initialCrateCount(analysis.detected_crate_count, remainingCrates(line)).value : 1;
  });
  const [pendingShop, setPendingShop] = useState<ShopId | null>(null);
  const confirm = useMutation(confirmUnloading);

  const line = lineId === null ? null : (lines.find((d) => d.invoice_line_id === lineId) ?? null);
  const remaining = line ? remainingCrates(line) : 0;
  const crateValue = Math.min(Math.max(1, crates), Math.max(1, remaining));

  const pick = (id: string) => {
    const chosen = lines.find((d) => d.invoice_line_id === id);
    if (!chosen) return;
    setLineId(id);
    setCrates(initialCrateCount(analysis.detected_crate_count, remainingCrates(chosen)).value);
    confirm.reset();
  };

  const unload = async (shopId: ShopId) => {
    if (!line || remaining <= 0) return;
    setPendingShop(shopId);
    const outcome = await confirm.run({
      invoice_line_id: line.invoice_line_id,
      shop_id: shopId,
      confirmed_crates: crateValue,
      ai_detected_crates: analysis.detected_crate_count,
      photo_url: analysis.photo_url,
      product_image_url: analysis.product_image_url,
    });
    setPendingShop(null);
    if (!outcome.ok) return;
    const posted = outcome.data.posted_to_ledger ? ", ya en inventario" : "";
    onDone(`${formatCount(crateValue, CRATE_WORDS)} en ${shopName(shops, shopId)}${posted}`);
  };

  return (
    <Modal
      open
      size="lg"
      dismissible={!confirm.pending}
      onClose={onClose}
      title={line ? "Descarga" : "¿Qué producto es?"}
      footer={
        <div className="grid grid-cols-2 gap-3">
          <Button variant="secondary" size="lg" icon={<Camera className="size-6" aria-hidden />} disabled={confirm.pending} onClick={onRetake}>
            Repetir foto
          </Button>
          {line ? (
            <Button
              variant="secondary"
              size="lg"
              icon={<ArrowLeft className="size-6" aria-hidden />}
              disabled={confirm.pending}
              onClick={() => {
                setLineId(null);
                confirm.reset();
              }}
            >
              Cambiar producto
            </Button>
          ) : (
            <Button variant="secondary" size="lg" onClick={onClose}>
              Cancelar
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        <CratePhotoSummary analysis={analysis} photoUrl={photoUrl} />
        {line === null ? (
          <ProductPickStep analysis={analysis} lines={lines} onPick={pick} />
        ) : (
          <CrateCountStep
            line={line}
            shops={shops}
            remaining={remaining}
            detected={analysis.detected_crate_count}
            prefill={initialCrateCount(analysis.detected_crate_count, remaining)}
            crates={crateValue}
            onCratesChange={setCrates}
            pendingShop={pendingShop}
            error={confirm.error}
            onConfirm={unload}
          />
        )}
      </div>
    </Modal>
  );
}
