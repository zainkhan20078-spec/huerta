"use client";

import { useEffect, useMemo, useState } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { LiveCatalog } from "@/hooks/useLiveCatalog";
import type { ClosingInfo } from "@/lib/closing/types";
import type { Product, ShopId } from "@/lib/contracts";
import { keepShownPictures, noteShopTablet, serverNow } from "@/lib/offline-pages/copy";
import { fromAnotherDay, savedText } from "@/lib/offline-pages/words";
import type { CopyMeta } from "@/lib/offline-pages/worker";
import { useKeepCopy } from "./useKeepCopy";

/** What people did in these days, on any tablet; not the figures that move with every sale. */
function doneIn(closing: ClosingInfo | null): unknown {
  return closing?.days.map((d) => [d.day, d.finished_at, d.counted, d.waste, d.booking?.id, d.booking?.made_at, d.cash.status === "none" ? null : [d.cash.count_id, d.cash.made_at], d.movements.map((m) => m.id)]);
}

/** After the last picture that came: one round for a whole tab of them. */
const PICTURES_SETTLE_MS = 3_000;

/** The pictures the till shows are kept for a day without a network, in the size this screen uses. */
function useKeepPictures(on: boolean, products: readonly Product[]): void {
  // Text, so that a poll that changes nothing starts nothing.
  const addresses = useMemo(() => JSON.stringify(products.flatMap((p) => p.image_url ?? [])), [products]);
  useEffect(() => {
    if (!on) return;
    const sources = new Set(JSON.parse(addresses) as string[]);
    let timer: ReturnType<typeof setTimeout>;
    const keep = () => {
      const shown = [...document.querySelectorAll<HTMLImageElement>("[data-till] img")].filter((img) => img.complete && img.naturalWidth > 0).map((img) => img.currentSrc);
      if (shown.length > 0) void keepShownPictures(shown, sources);
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(keep, PICTURES_SETTLE_MS);
    };
    soon();
    // "load" does not bubble, but it is seen on its way down.
    document.addEventListener("load", soon, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("load", soon, true);
    };
  }, [on, addresses]);
}

/**
 * "Abrir sin red" at the till: keeps its copy, made again when a price changes or somebody has noted something, on this
 * tablet or another, and asks before anything is sold at the prices of another day. `copy`: the page was opened from it
 * and the server has not answered since.
 */
export function TillCopy({ shopId, on, staff, sells, catalog, copy }: { shopId: ShopId; on: boolean; staff: boolean; sells: boolean; catalog: Pick<LiveCatalog, "products" | "transfers" | "closing">; copy: CopyMeta | null }) {
  const { products, transfers, closing } = catalog;
  const keeps = useKeepCopy(`/pos/${shopId}`, on, useMemo(() => JSON.stringify([products, transfers, doneIn(closing), closing?.prices]), [products, transfers, closing]));
  useKeepPictures(keeps, products);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (staff && keeps) noteShopTablet();
  }, [staff, keeps]);

  if (copy === null || accepted || !sells || !fromAnotherDay(copy.at, serverNow(copy))) return null;
  return (
    <Modal
      open
      dismissible={false}
      onClose={() => undefined}
      title={`Precios del ${savedText(copy.at)}`}
      footer={
        <div className="sm:flex sm:justify-end">
          <Button size="lg" variant="primary" className="max-sm:w-full" onClick={() => setAccepted(true)}>
            Vender con estos precios
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p>No hay red. Si después ha cambiado algún precio, esta caja todavía no lo sabe: míralo en los carteles antes de cobrar.</p>
        <InEnglish>No network. These prices are from another day: check them against the signs before selling.</InEnglish>
      </div>
    </Modal>
  );
}
