"use client";

import { Store } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Notice } from "@/components/ui/Notice";
import { NumberStepper } from "@/components/ui/NumberStepper";
import type { RequestError } from "@/lib/client/request";
import type { InitialCrateCount } from "@/lib/admin/drafts";
import type { DraftLineDto } from "@/lib/admin/types";
import type { ShopId } from "@/lib/contracts";
import { CRATE_WORDS, formatCount, formatInt } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { UNLOADING_SIGN_IN } from "./sign-in";

export interface CrateCountStepProps {
  line: DraftLineDto;
  shops: readonly Shop[];
  /** Crates still on the van for this line. */
  remaining: number;
  /** What the AI counted (shown when it differs from the factura). */
  detected: number;
  prefill: InitialCrateCount;
  crates: number;
  onCratesChange: (crates: number) => void;
  /** The shop being confirmed, while the mutation runs. */
  pendingShop: ShopId | null;
  error: RequestError | null;
  onConfirm: (shopId: ShopId) => void;
}

/**
 * The spec's question ("Detected 15 crates of Tomate Daniela, 50 left on factura. Which shop are
 * you unloading at?") in two steps: the editable count, then one big button per shop.
 */
export function CrateCountStep({ line, shops, remaining, detected, prefill, crates, onCratesChange, pendingShop, error, onConfirm }: CrateCountStepProps) {
  const busy = pendingShop !== null;
  const blocked = busy || remaining <= 0;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3 text-2xl leading-snug font-bold">
        <span>Detected</span>
        <NumberStepper value={crates} onChange={onCratesChange} min={1} max={Math.max(1, remaining)} label="Cajas a descargar" disabled={blocked} />
        <span>
          crates of {line.product_name} (<span className="num">{formatInt(remaining)}</span> left on factura). Which shop are you unloading at?
        </span>
      </div>

      {remaining <= 0 && <Notice tone="error">Esta línea ya está descargada por completo. Elige otro producto.</Notice>}
      {line.status === "published" && remaining > 0 && (
        <Notice tone="info">Este producto ya está publicado: las cajas entran al momento en el inventario de la tienda y no se pueden deshacer.</Notice>
      )}
      {prefill.exceeded && remaining > 0 && (
        <Notice tone="warn">
          La IA ha contado <span className="num font-bold">{formatCount(detected, CRATE_WORDS)}</span>, pero en la factura solo quedan{" "}
          <span className="num font-bold">{formatInt(remaining)}</span>. Revisa el número.
        </Notice>
      )}
      {prefill.noneDetected && remaining > 0 && <Notice tone="warn">La IA no ha contado cajas en la foto. Indica el número a mano.</Notice>}
      {error && <ErrorNotice error={error} signInHref={UNLOADING_SIGN_IN} />}

      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" role="group" aria-label="Tienda de descarga">
          {shops.map((shop) => (
            <Button
              key={shop.id}
              variant="primary"
              size="xl"
              fullWidth
              icon={<Store className="size-7" aria-hidden />}
              loading={pendingShop === shop.id}
              disabled={blocked}
              onClick={() => onConfirm(shop.id)}
            >
              {shop.name}
            </Button>
          ))}
        </div>
      </div>
    </>
  );
}
