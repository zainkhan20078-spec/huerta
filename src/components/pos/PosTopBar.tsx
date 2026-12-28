"use client";

import { ShoppingCart, Store, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import type { ShopId } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import type { ScaleController } from "@/lib/scale/controller";
import { ScaleControls } from "./ScaleControls";
import { SyncStatus } from "./SyncStatus";
import { WeightDisplay } from "./WeightDisplay";

export type PosTab = "venta" | "stock";

const TABS = [
  { value: "venta" as const, label: "Venta", icon: <ShoppingCart className="size-6" aria-hidden /> },
  { value: "stock" as const, label: "Stock Otras Tiendas", icon: <Store className="size-6" aria-hidden /> },
];

const MERMA_TAB = { value: "venta" as const, label: "Merma", icon: <Trash2 className="size-6" aria-hidden /> };

/**
 * Row 1: "Caja · Shop 1", the live weight and the scale controls.
 * Row 2: the screen switch, the "Merma" mode switch (selling screen only) and the sync pill.
 */
export function PosTopBar({
  shopId,
  shopName,
  scale,
  queue,
  tab,
  onTabChange,
  onOpenScaleSettings,
  spoilageActive,
  onToggleSpoilage,
}: {
  shopId: ShopId;
  shopName: string;
  scale: ScaleController;
  queue: SaleQueueApi;
  tab: PosTab;
  onTabChange: (tab: PosTab) => void;
  onOpenScaleSettings: () => void;
  spoilageActive: boolean;
  onToggleSpoilage: () => void;
}) {
  const till = useFeature("till");
  const otherShopStock = useFeature("other_shop_stock");
  const waste = useFeature("waste");
  // With the till off the first screen is the merma, not the sale.
  const tabs = TABS.map((t) => (t.value === "venta" && !till ? MERMA_TAB : t)).filter(
    (t) => (t.value === "venta" ? till || waste : otherShopStock),
  );
  return (
    <header className="flex flex-col gap-2 border-b border-line bg-surface px-4 py-2">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <h1 className="shrink-0 text-2xl font-bold leading-tight">
          {till ? "Caja" : "Tienda"} · {shopName}
        </h1>
        <WeightDisplay controller={scale} className="flex-1" />
        <ScaleControls controller={scale} onOpenSettings={onOpenScaleSettings} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl<PosTab> label="Pantalla" size="lg" value={tab} onChange={onTabChange} options={tabs} />
        {tab === "venta" && till && waste && (
          <Button
            size="lg"
            variant={spoilageActive ? "danger" : "secondary"}
            aria-pressed={spoilageActive}
            icon={<Trash2 className="size-6" aria-hidden />}
            onClick={onToggleSpoilage}
          >
            Merma
          </Button>
        )}
        <div className="ml-auto">
          <SyncStatus queue={queue} shopId={shopId} />
        </div>
      </div>
    </header>
  );
}
