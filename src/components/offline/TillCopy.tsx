"use client";

import { useEffect, useMemo, useState } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { Product, ShopId } from "@/lib/contracts";
import { noteShopTablet, serverNow } from "@/lib/offline-pages/copy";
import { ageText, fromAnotherDay } from "@/lib/offline-pages/words";
import type { CopyMeta } from "@/lib/offline-pages/worker";
import { useKeepCopy } from "./useKeepCopy";

/**
 * "Abrir sin red" at the till: keeps its copy, made again when a price changes, and asks before anything is sold at the
 * prices of another day. `copy`: the page was opened from it and the server has not answered since.
 */
export function TillCopy({ shopId, on, staff, sells, products, copy }: { shopId: ShopId; on: boolean; staff: boolean; sells: boolean; products: readonly Product[]; copy: CopyMeta | null }) {
  useKeepCopy(`/pos/${shopId}`, on, useMemo(() => JSON.stringify(products), [products]));
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (staff) noteShopTablet();
  }, [staff]);

  if (copy === null || accepted || !sells || !fromAnotherDay(copy.at, serverNow(copy))) return null;
  return (
    <Modal
      open
      dismissible={false}
      onClose={() => undefined}
      title={`Precios ${ageText(copy.at, serverNow(copy))}`}
      footer={
        <div className="sm:flex sm:justify-end">
          <Button size="lg" variant="primary" className="max-sm:w-full" onClick={() => setAccepted(true)}>
            Vender con estos precios
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p>No hay red. Si hoy ha cambiado algún precio, esta caja todavía no lo sabe: míralo en los carteles antes de cobrar.</p>
        <InEnglish>No network. These prices are from another day: check them against the signs before selling.</InEnglish>
      </div>
    </Modal>
  );
}
