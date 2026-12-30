"use client";

import { CircleCheck, CircleX, Clock, CloudOff, Radio, RefreshCw, Search, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/TextField";
import type { Tone } from "@/components/ui/tones";
import type { Product, ShopId, StockTransfer, TransferStatus } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { CRATE_WORDS, formatCount, UNIT_WORDS } from "@/lib/money";
import { shownStockOf, type InventoryGrams, type InventoryUnits, type NotCurrentStock } from "@/lib/pos/catalog";
import { shownUnitsOf, soldByUnit } from "@/lib/pos/unit-stock";
import { PackagedCount } from "./closing/counts/PackagedCount";
import type { CatalogMode } from "@/lib/pos/live-catalog-store";
import { shopName, type Shop } from "@/lib/shops";
import { formatTimeMadrid } from "@/lib/time";
import { SaleTabBar } from "./SaleTabBar";
import { productsFor, searchProducts, type SaleTab } from "./sale-tabs";
import { StockTable } from "./StockTable";
import { useTill } from "./till-context";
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
        <p className="font-semibold">{productName}</p>
        <p className="text-sm text-ink-muted">
          <span className="num">{formatCount(t.crates_requested, CRATE_WORDS)}</span>{" "}
          {t.units_amount != null && <span className="num">({formatCount(t.units_amount, UNIT_WORDS)}) </span>}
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
  popular,
  inventory,
  units,
  notCurrent,
  transfers,
  shopId,
  shops,
  mode,
  old = false,
  onTransferRequested,
  onCounting,
}: {
  products: readonly Product[];
  /** Ids for "Más vendidos", as on the till. */
  popular: readonly string[];
  inventory: InventoryGrams;
  units: InventoryUnits;
  notCurrent: NotCurrentStock;
  transfers: readonly StockTransfer[];
  shopId: ShopId;
  shops: readonly Shop[];
  mode: CatalogMode;
  /** Without a network, or opened from its copy ("Abrir sin red"): the figures may no longer be so. */
  old?: boolean;
  /** The request was stored and the owner alerted: the till shows this confirmation. */
  onTransferRequested: (message: string) => void;
  /** The count of packaged goods is open: it takes the whole screen, as a step of the closing does. */
  onCounting?: (on: boolean) => void;
}) {
  const [category, setCategory] = useState<SaleTab>("Todo");
  // A name typed looks through every product; choosing a tab clears it.
  const [query, setQuery] = useState("");
  const [transferTarget, setTransferTarget] = useState<TransferTarget | null>(null);
  const offers = useFeature("offers");
  const transfersOn = useFeature("transfers");
  const packaged = useFeature("packaged_goods") && products.some(soldByUnit);
  const [countingUnits, setCountingUnits] = useState(false);
  const gone = (category === "Ofertas" && !offers) || (category === "Envasados" && !packaged);
  const shownCategory = gone ? "Todo" : category;
  const searching = query.trim() !== "";
  const visible = useMemo(() => {
    if (searching) return searchProducts(products, query);
    const listed = productsFor(shownCategory, products, popular);
    // The till's two screens of "Más vendidos" mean nothing in a table: here they are one list by name.
    return shownCategory === "top" ? products.filter((p) => listed.includes(p)) : listed;
  }, [searching, products, query, shownCategory, popular]);
  const productNames = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const here = shopName(shops, shopId);
  const today = useTill().clock.day();

  const fullScreen = countingUnits && packaged;
  useEffect(() => {
    onCounting?.(fullScreen);
    return () => onCounting?.(false);
  }, [fullScreen, onCounting]);

  if (fullScreen) {
    return (
      <main className="flex min-h-0 flex-1 flex-col">
        <PackagedCount onBack={() => setCountingUnits(false)} onDone={() => setCountingUnits(false)} say={onTransferRequested} />
      </main>
    );
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 short:flex-none short:overflow-visible big-text:flex-none big-text:overflow-visible">
      <SaleTabBar
        value={shownCategory}
        products={products}
        onChange={(tab) => {
          setQuery("");
          setCategory(tab);
        }}
      />
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <TextField
          id="stock-search"
          label="Buscar producto"
          type="search"
          value={query}
          onValueChange={setQuery}
          leading={<Search className="size-6" aria-hidden />}
          className="min-w-0 flex-1 sm:max-w-sm"
          // The native × is too small to tap; "Borrar" beside the box does it.
          inputClassName="[&::-webkit-search-cancel-button]:appearance-none"
        />
        {searching && (
          <Button variant="ghost" onClick={() => setQuery("")}>
            Borrar
          </Button>
        )}
        {packaged && <Button onClick={() => setCountingUnits(true)}>Contar envasados</Button>}
        <p className="ml-auto inline-flex items-center gap-2 text-sm font-semibold text-ink-muted max-sm:ml-0 max-sm:basis-full">
          {old ? <CloudOff className="size-4" aria-hidden /> : mode === "live" ? <Radio className="size-4 text-primary" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
          {old ? "Sin red: puede haber cambiado" : mode === "live" ? "En directo" : "Se actualiza cada pocos segundos"}
        </p>
      </div>

      <InEnglish>Stock in the three shops. Tap another shop’s figure to ask for crates.</InEnglish>

      <StockTable products={visible} inventory={inventory} units={units} notCurrent={notCurrent} today={today} shopId={shopId} shops={shops} onRequestTransfer={(product, fromShopId) => setTransferTarget({ product, fromShopId })} empty={searching ? "Ningún producto con ese nombre." : "No hay productos en esta categoría."} />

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
          available={(soldByUnit(transferTarget.product) ? shownUnitsOf({ inventory, units, notCurrent }, transferTarget.fromShopId, transferTarget.product.id) : shownStockOf({ inventory, units, notCurrent }, transferTarget.fromShopId, transferTarget.product.id))}
          today={today}
          onClose={() => setTransferTarget(null)}
          onDone={(message) => {
            setTransferTarget(null);
            onTransferRequested(message);
          }}
        />
      )}
    </main>
  );
}
