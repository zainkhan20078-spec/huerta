"use client";

import { ArrowLeft } from "lucide-react";
import { InEnglish } from "@/components/demo/InEnglish";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { useLeaveTill } from "@/hooks/useLeaveTill";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import type { ShopId } from "@/lib/contracts";
import { SyncStatus } from "./SyncStatus";

/**
 * A tablet with everything switched off in "Funciones" (till, merma and other shops' stock).
 * The till stays mounted around it: sales charged before keep being sent, and switching any
 * of them back on brings the screen back by itself.
 */
export function TillOff({ shopId, shopName, queue, onStay }: { shopId: ShopId; shopName: string; queue: SaleQueueApi; onStay: () => void }) {
  const leave = useLeaveTill(onStay);
  return (
    // The page's left edge and no decoration: what is off, what still happens, the way out.
    <main className="flex min-h-dvh flex-col items-start gap-4 bg-canvas px-4 py-6 lg:px-6 lg:py-8">
      <h1 className="text-2xl font-bold lg:text-3xl">Tablet de {shopName} apagada</h1>
      <p className="max-w-[40rem] text-lg text-ink-muted">
        El encargado ha apagado la venta, la merma y el stock en esta tablet. Lo ya cobrado y lo ya apuntado se siguen enviando.
      </p>
      <InEnglish className="-mt-2">Selling, waste and stock are switched off on this tablet. What was already charged or noted is still sent.</InEnglish>
      {/* Its own row: the alarm's key would otherwise drift to the far right. */}
      <div className="flex">
        <SyncStatus queue={queue} shopId={shopId} onStay={onStay} />
      </div>
      <ButtonLink href="/" onNavigate={leave("/")} size="lg" icon={<ArrowLeft className="size-6" aria-hidden />}>
        <span className="flex flex-col items-start leading-tight">
          Volver al inicio
          <InEnglish as="small" className="leading-tight">
            Back to the start
          </InEnglish>
        </span>
      </ButtonLink>
    </main>
  );
}
