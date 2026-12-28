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

// Phones drop the icons so the three keys of the second row fit.
const TABS = [
  { value: "venta" as const, label: "Venta", icon: <ShoppingCart className="size-6 max-sm:hidden" aria-hidden /> },
  { value: "stock" as const, label: "Otras tiendas", icon: <Store className="size-6 max-sm:hidden" aria-hidden /> },
];

const MERMA_TAB = { value: "venta" as const, label: "Merma", icon: <Trash2 className="size-6 max-sm:hidden" aria-hidden /> };

/**
 * Row 1: "Caja Tienda 1", the live weight and the scale controls.
 * Row 2: the screen switch, the "Merma" mode key (selling screen only) and the sync status.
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
    <header className="flex flex-col gap-2 border-b border-line bg-surface px-4 py-2 max-sm:gap-1.5 max-sm:px-3 max-sm:py-1.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:flex-nowrap max-sm:gap-x-2">
        {/* The shops are called "Tienda 1": with the till off the name alone says it. */}
        <h1 className="shrink-0 text-2xl leading-tight font-bold max-sm:line-clamp-2 max-sm:w-16 max-sm:text-sm">{till ? `Caja ${shopName}` : shopName}</h1>
        <WeightDisplay controller={scale} className="flex-1" />
        <ScaleControls controller={scale} onOpenSettings={onOpenScaleSettings} />
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:flex-nowrap">
        <SegmentedControl<PosTab>
          label="Pantalla"
          size="lg"
          value={tab}
          onChange={onTabChange}
          options={tabs}
          className="max-sm:min-w-0 max-sm:flex-2 max-sm:*:flex-1 max-sm:*:px-1 max-sm:*:text-base max-sm:*:leading-tight"
        />
        {tab === "venta" && till && waste && (
          <Button
            size="lg"
            variant={spoilageActive ? "danger" : "secondary"}
            aria-pressed={spoilageActive}
            icon={<Trash2 className="size-6 max-sm:hidden" aria-hidden />}
            onClick={onToggleSpoilage}
            className="max-sm:min-w-0 max-sm:flex-1 max-sm:px-2 max-sm:text-base"
          >
            Merma
          </Button>
        )}
        <SyncStatus queue={queue} shopId={shopId} />
      </div>
    </header>
  );
}
