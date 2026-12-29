"use client";

import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { useMutation } from "@/hooks/useMutation";
import { loginHref } from "@/lib/auth/login-href";
import type { ActionResult, ShopId } from "@/lib/contracts";
import { formatLongDayEs } from "@/lib/time";
import { markShopNotOpened, restartShopStock } from "./actions";

export interface UnknownStock {
  shopId: ShopId;
  shopName: string;
  /** The latest day without complete sales. */
  day: string;
  /** That day has no tickets. */
  canMarkClosed: boolean;
}

export interface NotOpenedShop {
  shopId: ShopId;
  shopName: string;
}

function why({ day, canMarkClosed }: UnknownStock): string {
  return canMarkClosed
    ? `El ${formatLongDayEs(day)} no hay ningún ticket. Si no abrió, márcalo. Si abrió y no se apuntó lo vendido, empieza el stock de cero.`
    : `El ${formatLongDayEs(day)} la caja estuvo apagada parte del día y faltan ventas. Para volver a saber el stock, empiézalo de cero.`;
}

/**
 * Above the sums: the shops whose stock is not known now, each with what puts it right, and the
 * shops of this day marked as not opened, with a way back.
 */
export function StockFixes({ fixes, day, notOpened }: { fixes: readonly UnknownStock[]; day: string; notOpened: readonly NotOpenedShop[] }) {
  const router = useRouter();
  const [restarting, setRestarting] = useState<UnknownStock | null>(null);
  // A write that never reached the server says so here, and the screen stays.
  const { run: send, pending, error } = useMutation((call: () => Promise<ActionResult<null>>) => call());

  const run = async (call: () => Promise<ActionResult<null>>) => {
    const done = await send(call);
    setRestarting(null);
    if (done.ok) router.refresh();
  };

  if (fixes.length === 0 && notOpened.length === 0 && error === null) return null;
  return (
    <div className="mt-3 flex max-w-[48rem] flex-col gap-2 print:hidden">
      {error !== null && <ErrorNotice error={error} signInHref={loginHref(`/admin/cierre?dia=${day}`)} />}
      {fixes.map((fix) => (
        <Notice key={fix.shopId} tone="warn" title={`No se sabe el stock de ${fix.shopName}`}>
          <p>{why(fix)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {fix.canMarkClosed && (
              <Button disabled={pending} onClick={() => run(() => markShopNotOpened({ shop_id: fix.shopId, day: fix.day, did_not_open: true }))}>
                No abrió ese día
              </Button>
            )}
            <Button disabled={pending} icon={<RotateCcw className="size-6" aria-hidden />} onClick={() => setRestarting(fix)}>
              Empezar el stock de cero
            </Button>
          </div>
        </Notice>
      ))}
      {notOpened.map((shop) => (
        <div key={shop.shopId} className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p>{shop.shopName} está marcada como no abierta este día.</p>
          <Button disabled={pending} onClick={() => run(() => markShopNotOpened({ shop_id: shop.shopId, day, did_not_open: false }))}>
            Sí abrió
          </Button>
        </div>
      ))}
      {restarting !== null && (
        <Modal
          open
          dismissible={!pending}
          onClose={() => setRestarting(null)}
          title={`¿Empezar de cero el stock de ${restarting.shopName}?`}
          footer={
            <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-end">
              <Button size="lg" disabled={pending} onClick={() => setRestarting(null)}>
                Cancelar
              </Button>
              <Button size="lg" variant="danger" loading={pending} onClick={() => run(() => restartShopStock({ shop_id: restarting.shopId }))}>
                Empezar de cero
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            <p>El stock apuntado de esta tienda deja de contar: desde hoy solo cuenta lo que llegue y lo que se venda.</p>
            <p>Lo que quede del género anterior no estará en el stock. Los días anteriores no cambian. No se puede deshacer.</p>
          </div>
        </Modal>
      )}
    </div>
  );
}
