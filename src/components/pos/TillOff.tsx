"use client";

import { ArrowLeft } from "lucide-react";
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
    // The page's left edge and no decoration: what is off, what still happens, the way out.
    <main className="flex min-h-dvh flex-col items-start gap-4 bg-canvas px-4 py-6 lg:px-6 lg:py-8">
      <h1 className="text-2xl font-bold lg:text-3xl">Tablet de {shopName} apagada</h1>
      <p className="max-w-[40rem] text-lg text-ink-muted">
        El encargado ha apagado la venta, la merma y el stock en esta tablet. Las ventas ya cobradas se siguen enviando.
      </p>
      <SyncStatus queue={queue} shopId={shopId} />
      <ButtonLink href="/" size="lg" icon={<ArrowLeft className="size-6" aria-hidden />}>
        Volver al inicio
      </ButtonLink>
    </main>
  );
}
