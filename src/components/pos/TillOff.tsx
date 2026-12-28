"use client";

import { ArrowLeft, PowerOff } from "lucide-react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import type { ShopId } from "@/lib/contracts";
import { SyncStatus } from "./SyncStatus";

/**
 * A tablet with everything switched off in "Funciones" (till, merma and other shops' stock).
 * The till stays mounted around it: sales charged before keep being sent, and switching any
 * of them back on brings the screen back by itself.
 */
export function TillOff({ shopId, shopName, queue }: { shopId: ShopId; shopName: string; queue: SaleQueueApi }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-canvas p-6 text-center">
      <PowerOff className="size-14 text-ink-muted" aria-hidden />
      <h1 className="text-2xl font-bold">Tablet de {shopName} apagada</h1>
      <p className="max-w-md text-lg text-ink-muted">
        El encargado ha apagado la venta, la merma y el stock en esta tablet. Las ventas ya cobradas se siguen enviando.
      </p>
      <SyncStatus queue={queue} shopId={shopId} />
      <ButtonLink href="/" size="lg" icon={<ArrowLeft className="size-6" aria-hidden />}>
        Volver al inicio
      </ButtonLink>
    </main>
  );
}
