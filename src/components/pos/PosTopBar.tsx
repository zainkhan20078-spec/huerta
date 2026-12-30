"use client";

import { DoorClosed, House, ShoppingCart, Store, Trash2 } from "lucide-react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { SegmentedControl, type SegmentOption } from "@/components/ui/SegmentedControl";
import { useLeaveTill } from "@/hooks/useLeaveTill";
import { usePhone } from "@/hooks/usePhone";
import { useScaleStatus } from "@/hooks/useSerialScale";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import type { RequestError } from "@/lib/client/request";
import type { ShopId } from "@/lib/contracts";
import type { Entry } from "@/lib/offline/outbox";
import { cn } from "@/lib/cn";
import { useFeature } from "@/lib/features/client";
import type { ScaleController } from "@/lib/scale/controller";
import { cashDoor } from "./closing/cash/door";
import { pricesDoor } from "./prices/door";
import { ScaleControls, scaleParts } from "./ScaleControls";
import { SyncStatus } from "./SyncStatus";
import { WeightDisplay } from "./WeightDisplay";

/** "cerrar" is "Cerrar tienda", which has a header of its own. */
export type PosTab = "venta" | "stock" | "precios" | "cerrar";

/** The screen keys: "Merma" is the selling screen in waste mode, so only one key is ever lit. */
type ScreenKey = PosTab | "merma";

// Phones drop the icons so the three keys of the second row fit.
const SCREENS: SegmentOption<ScreenKey>[] = [
  { value: "venta", label: "Venta", icon: <ShoppingCart className="size-6 max-sm:hidden low:hidden" aria-hidden /> },
  { value: "stock", label: "Otras tiendas", icon: <Store className="size-6 max-sm:hidden low:hidden" aria-hidden /> },
  { value: "merma", label: "Merma", icon: <Trash2 className="size-6 max-sm:hidden low:hidden" aria-hidden />, tone: "danger" },
  { value: "cerrar", label: "Cerrar tienda" },
];

/** Below 1280 px the keys drop their icons, not their words, so that one row holds them all. */
const DOOR = "shrink-0 max-xl:px-3 max-xl:[&>svg]:hidden";

/** The door is a constant of the build: the same hook at every render. */
const usePricesCount: () => number = pricesDoor?.useCount ?? (() => 0);

/**
 * Row 1: "Caja Tienda 1" (with the demo tag in the public demo), the live weight and the
 * scale controls. Row 2: Venta, Otras tiendas and Merma, "Dinero" and "Cerrar tienda", and the one status that
 * matters. On phones "Cerrar tienda" is the last part of the chooser, and "Dinero" a row of its list.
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
  demo,
  catalogError,
  neverLoaded,
  onStay,
  onCorrect,
  onMoney,
  onCloseShop,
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
  demo: boolean;
  /** The stock could not be refreshed. */
  catalogError: RequestError | null;
  neverLoaded: boolean;
  /** A way out of the till was tapped without a network. */
  onStay: () => void;
  /** The way to a refused entry's own form, if this till has it. */
  onCorrect: (entry: Entry) => (() => void) | undefined;
  /** "Dinero"; null while it is off or not built. */
  onMoney: (() => void) | null;
  /** "Cerrar tienda"; null while it is off. */
  onCloseShop: (() => void) | null;
}) {
  const leave = useLeaveTill(onStay);
  const till = useFeature("till");
  const scaleStatus = useScaleStatus(scale);
  const { weight } = scaleParts(till, scaleStatus);
  // A phone has no room for a figure nobody weighs beside "Conectar balanza", settings and home: it shows the
  // weight once a scale is there. The key "Conectar balanza" says that none is.
  const noScale = scaleStatus !== "connected" && scaleStatus !== "simulated";
  const otherShopStock = useFeature("other_shop_stock");
  const waste = useFeature("waste");
  const phone = usePhone();
  const prices = useFeature("scale_price_list");
  const [venta, stock, merma, cerrar] = SCREENS;
  const waitingPrices = usePricesCount();
  const precios: SegmentOption<ScreenKey>[] =
    pricesDoor !== null && prices && !till ? [
          {
            value: "precios",
            // The comma is only heard, "Precios nuevos, 4". It stays in the line, unseen: taken out, a space would be read before it.
            label: (
              <>
                {pricesDoor.label}
                {waitingPrices > 0 && <span className="text-transparent select-none">,</span>}
              </>
            ),
            icon: <pricesDoor.Icon className="size-6 max-xl:hidden low:hidden" aria-hidden />,
            badge: waitingPrices > 0 ? waitingPrices : undefined,
          },
        ]
      : [];
  // With the till off the product screen is the merma, so it comes first and stays selected.
  const keys = [
    ...(till ? [venta] : waste ? [merma] : []),
    ...(otherShopStock ? [stock] : []),
    ...(till && waste ? [merma] : []),
    ...precios,
    ...(phone && onCloseShop ? [cerrar] : []),
  ];
  const screen: ScreenKey = tab === "stock" || tab === "precios" ? tab : spoilageActive || !till ? "merma" : "venta";
  // "Merma" turns the mode on (a second tap turns it off); any other key leaves it.
  const choose = (key: ScreenKey) => {
    if (key === "cerrar") {
      onCloseShop?.();
      return;
    }
    if (key === "merma") {
      onTabChange("venta");
      if (till) onToggleSpoilage();
      return;
    }
    if (till && spoilageActive) onToggleSpoilage();
    onTabChange(key);
  };
  return (
    // In a window 480 px high or less (low), both rows are one: name, weight, screens, keys.
    <header className="flex flex-col gap-2 border-b border-line bg-surface px-4 py-2 max-sm:gap-1 max-sm:px-2 max-sm:py-1 snug:gap-1 snug:py-1 low:flex-row low:flex-wrap low:items-center low:gap-2 low:px-2 low:py-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:flex-nowrap max-sm:gap-x-1 low:contents">
        {/* The demo tag sits beside the heading, never inside it (the h1 stays "Caja Tienda 1").
            With the till off the shop's name alone says it. */}
        <div className="flex shrink-0 items-center gap-3 max-sm:w-16 max-sm:flex-col max-sm:items-start max-sm:gap-1 low:w-16 low:flex-col low:items-start low:gap-1">
          <h1 className="text-2xl leading-tight font-bold max-sm:line-clamp-2 max-sm:text-sm low:line-clamp-2 low:text-sm">
            {till && <span className="max-sm:sr-only low:sr-only">Caja </span>}
            {shopName}
          </h1>
          {demo && (
            <p data-demo-tag className="shrink-0 rounded-tag border border-field px-2 text-sm font-semibold">
              <span aria-hidden>
                Demo<span className="max-lg:hidden low:hidden">: datos inventados</span>
              </span>
              <span className="sr-only">Demo pública: datos inventados, no es una tienda real.</span>
            </p>
          )}
        </div>
        {/* From sm up the keys drop to a second line rather than over the weight. */}
        {weight ? <WeightDisplay controller={scale} className={cn("flex-1 sm:min-w-fit", noScale && "max-sm:sr-only")} /> : <div className="flex-1" />}
        {weight && noScale && <div className="flex-1 sm:hidden" />}
        {/* The two keys, last of the one row when low. */}
        <div className="contents low:order-last low:flex low:gap-2">
          <ScaleControls controller={scale} onOpenSettings={onOpenScaleSettings} demo={demo} />
          {/* The demo's way back to the start page; a shop's tablet stays on its till. */}
          {demo && (
            <ButtonLink href="/" onNavigate={leave("/")} icon={<House className="size-6" aria-hidden />} className="shrink-0 max-lg:size-16 max-lg:px-0 max-sm:min-w-16 low:size-16 low:min-w-16 low:px-0">
              <span className="flex flex-col items-start leading-tight max-lg:sr-only low:sr-only">
                Inicio
                <InEnglish as="small" className="leading-tight">
                  Home
                </InEnglish>
              </span>
            </ButtonLink>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:flex-nowrap low:contents">
        <SegmentedControl<ScreenKey>
          label="Pantalla"
          size="lg"
          value={screen}
          onChange={choose}
          options={keys}
          // On a phone a key with a count has it under its words.
          className="max-sm:min-w-0 max-sm:flex-1 max-sm:*:flex-1 max-sm:*:px-1 max-sm:*:text-base max-sm:*:leading-tight max-sm:[&>:has(.rounded-full)]:flex-col max-sm:[&>:has(.rounded-full)]:gap-0 max-sm:[&>:has(.rounded-full)]:leading-4.5! max-sm:[&_.rounded-full]:py-0 low:min-w-0 low:*:px-2.5 low:*:text-base low:*:leading-tight"
        />
        {!phone && onMoney && cashDoor && (
          <Button size="lg" icon={<cashDoor.Icon className="size-6" aria-hidden />} onClick={onMoney} className={DOOR}>
            {cashDoor.label}
          </Button>
        )}
        {!phone && onCloseShop && (
          <Button size="lg" icon={<DoorClosed className="size-6" aria-hidden />} onClick={onCloseShop} className={DOOR}>
            Cerrar tienda
          </Button>
        )}
        <SyncStatus queue={queue} shopId={shopId} catalogError={catalogError} neverLoaded={neverLoaded} onStay={onStay} onCorrect={onCorrect} />
      </div>
    </header>
  );
}
