"use client";

import { CircleCheck, CircleX, Clock, Radio, RefreshCw, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import type { Tone } from "@/components/ui/tones";
import type { Product, ShopId, StockTransfer, TransferStatus } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import { filterProducts, stockGrams, type InventoryGrams, type PosCategory } from "@/lib/pos/catalog";
import type { CatalogMode } from "@/lib/pos/live-catalog-store";
import { shopName, type Shop } from "@/lib/shops";
import { formatTimeMadrid } from "@/lib/time";
import { CategoryTabs } from "./CategoryTabs";
import { StockTable } from "./StockTable";
import { TransferRequestModal, type TransferTarget } from "./TransferRequestModal";

const STATUS_BADGE: Record<TransferStatus, { label: string; tone: Tone; Icon: LucideIcon }> = {
  pending: { label: "Pendiente", tone: "warn", Icon: Clock },
  approved: { label: "Aprobado", tone: "ok", Icon: CircleCheck },
  rejected: { label: "Rechazado", tone: "alert", Icon: CircleX },
};

function TransferRow({ t, productName, shops, direction }: { t: StockTransfer; productName: string; shops: readonly Shop[]; direction: "in" | "out" }) {
  const { label, tone, Icon } = STATUS_BADGE[t.status];
  return (
    <li className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{productName}</p>
        <p className="text-sm text-ink-muted">
          <span className="num">{formatCount(t.crates_requested, CRATE_WORDS)}</span>{" "}
          {direction === "in" ? `desde ${shopName(shops, t.from_shop_id)}` : `para ${shopName(shops, t.to_shop_id)}`} a las{" "}
          <span className="num">{formatTimeMadrid(t.requested_at)}</span>
        </p>
      </div>
      <Badge tone={tone} icon={<Icon aria-hidden />}>
        {label}
      </Badge>
    </li>
  );
}

function TransferSection({ id, title, transfers, productNames, shops, direction, empty }: {
  id: string;
  title: string;
  transfers: readonly StockTransfer[];
  productNames: ReadonlyMap<string, string>;
  shops: readonly Shop[];
  direction: "in" | "out";
  empty: string | null;
}) {
  if (transfers.length === 0 && empty === null) return null;
  return (
    <section aria-labelledby={id} className="rounded-card border border-line bg-surface">
      <h2 id={id} className="border-b border-line px-4 py-3 text-lg font-bold">
        {title}
      </h2>
      {transfers.length === 0 ? (
        <p className="px-4 py-4 text-ink-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line">
          {transfers.map((t) => (
            <TransferRow key={t.id} t={t} productName={productNames.get(t.product_id) ?? "Producto"} shops={shops} direction={direction} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** "Otras tiendas": live stock of every product in the 3 shops side by side, "Pedir traspaso" and the requests. */
export function StockHub({
  products,
  inventory,
  transfers,
  shopId,
  shops,
  mode,
  onTransferRequested,
}: {
  products: readonly Product[];
  inventory: InventoryGrams;
  transfers: readonly StockTransfer[];
  shopId: ShopId;
  shops: readonly Shop[];
  mode: CatalogMode;
  /** The request was stored and the owner alerted: the till shows this confirmation. */
  onTransferRequested: (message: string) => void;
}) {
  const [category, setCategory] = useState<PosCategory>("Todo");
  const [transferTarget, setTransferTarget] = useState<TransferTarget | null>(null);
  const offers = useFeature("offers");
  const transfersOn = useFeature("transfers");
  const shownCategory = offers || category !== "Ofertas" ? category : "Todo";
  const visible = useMemo(() => filterProducts(products, shownCategory), [products, shownCategory]);
  const productNames = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const here = shopName(shops, shopId);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CategoryTabs value={shownCategory} onChange={setCategory} label="Categoría (stock)" />
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-ink-muted">
          {mode === "live" ? <Radio className="size-4 text-primary" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
          {mode === "live" ? "En directo" : "Se actualiza cada pocos segundos"}
        </p>
      </div>

      <StockTable products={visible} inventory={inventory} shopId={shopId} shops={shops} onRequestTransfer={(product, fromShopId) => setTransferTarget({ product, fromShopId })} />

      {transfersOn && (
        <>
          <TransferSection
            id="mis-traspasos"
            title={`Traspasos pedidos por ${here}`}
            transfers={transfers.filter((t) => t.to_shop_id === shopId)}
            productNames={productNames}
            shops={shops}
            direction="in"
            empty="Sin solicitudes recientes. Toca el stock de otra tienda para pedir un traspaso."
          />
          <TransferSection
            id="traspasos-salientes"
            title={`Otras tiendas piden a ${here}`}
            transfers={transfers.filter((t) => t.from_shop_id === shopId)}
            productNames={productNames}
            shops={shops}
            direction="out"
            empty={null}
          />
        </>
      )}

      {transfersOn && transferTarget && (
        <TransferRequestModal
          key={`${transferTarget.product.id}:${transferTarget.fromShopId}`}
          target={transferTarget}
          toShopId={shopId}
          shops={shops}
          availableGrams={stockGrams(inventory, transferTarget.fromShopId, transferTarget.product.id)}
          onClose={() => setTransferTarget(null)}
          onDone={(message) => {
            setTransferTarget(null);
            onTransferRequested(message);
          }}
        />
      )}
    </div>
  );
}
