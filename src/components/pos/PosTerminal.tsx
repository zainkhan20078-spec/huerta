"use client";

import { useCallback, useReducer, useState } from "react";
import { Toast, TOAST_MS } from "@/components/ui/Toast";
import { useCheckout } from "@/hooks/useCheckout";
import { useLiveCatalog } from "@/hooks/useLiveCatalog";
import { useSaleQueue } from "@/hooks/useSaleQueue";
import { useSerialScale } from "@/hooks/useSerialScale";
import { useSpoilageMode } from "@/hooks/useSpoilageMode";
import { useTransient } from "@/hooks/useTransient";
import { playAddChime, playErrorTone, unlockAudio } from "@/lib/audio/chime";
import { cn } from "@/lib/cn";
import type { PaymentMethod, Product, ShopId } from "@/lib/contracts";
import { randomUuid } from "@/lib/pos/device";
import type { PosInventoryResponse, SpoilageResponse } from "@/lib/pos/schemas";
import { spoilageLedgerEvent, spoilageRecordedMessage, type SpoilageTarget } from "@/lib/pos/spoilage-client";
import { EMPTY_TICKET, MAX_TICKET_LINES, ticketReducer, ticketTotal } from "@/lib/pos/ticket";
import { checkScaleWeight, checkWeighing, type WeighingCheck } from "@/lib/pos/weighing";
import type { Shop } from "@/lib/shops";
import { PosTopBar, type PosTab } from "./PosTopBar";
import { SaleView, type TapNotice } from "./SaleView";
import type { SaleTab } from "./sale-tabs";
import { ScaleSettingsModal } from "./ScaleSettingsModal";
import { ScaleSimulatorPanel } from "./ScaleSimulatorPanel";
import { displayShopName } from "./shop-display-name";
import { SpoilageConfirmModal } from "./SpoilageConfirmModal";
import { StockHub } from "./StockHub";
import { TicketPanel } from "./TicketPanel";

export interface PosTerminalProps {
  shopId: ShopId;
  shops: readonly Shop[];
  initial: PosInventoryResponse;
  /** Ids for "Más vendidos", most sold first (kept for the whole visit). */
  popular: readonly string[];
  /** The server could not load the catalog; the client reconciliation will retry. */
  initialLoadFailed: boolean;
  /** Public demo: start on the simulated scale (there is no hardware) and say it is a demo. */
  demo?: boolean;
}

/**
 * The ticket's size, set once on the till's root: a 24rem (xl: 26rem) column beside the product
 * grid from lg, a bottom panel at most 48dvh tall below lg. The ticket and the toast both read it.
 */
const TICKET_SIZE = "[--ticket-w:24rem] [--ticket-max-h:48dvh] xl:[--ticket-w:26rem]";
const TICKET_PANEL_CLASS = "max-h-(--ticket-max-h) border-t lg:max-h-none lg:w-(--ticket-w) lg:shrink-0 lg:border-l lg:border-t-0";

/** "Esperando peso estable" and "Pon el producto" pass by themselves; the rest needs the cashier. */
function weighingNotice(check: Extract<WeighingCheck, { ok: false }>): TapNotice {
  return { tone: check.problem === "unstable" || check.problem === "no-weight" ? "warn" : "error", text: check.message };
}

/**
 * Touchscreen till for one shop (spec §S4 + §S6): live scale, product grid, ticket with
 * offline-safe checkout, merma and the multi-shop stock hub. This component only wires the
 * screens together; it never subscribes to scale readings (see useSerialScale).
 */
export function PosTerminal({ shopId, shops, initial, popular, initialLoadFailed, demo = false }: PosTerminalProps) {
  const scale = useSerialScale(demo);
  const queue = useSaleQueue();
  const catalog = useLiveCatalog(initial);
  const checkout = useCheckout(queue, shopId);
  const spoilage = useSpoilageMode();

  const [tab, setTab] = useState<PosTab>("venta");
  const [category, setCategory] = useState<SaleTab>("top");
  const [ticket, dispatch] = useReducer(ticketReducer, EMPTY_TICKET);
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, showNotice, clearNotice] = useTransient<TapNotice>(3_500);
  const [toast, showToast, clearToast] = useTransient<string>(TOAST_MS);
  const [flashProductId, flashProduct] = useTransient<string>(700);
  const lineCount = ticket.lines.length;
  const { active: spoilageActive, confirm: confirmSpoilage } = spoilage;
  const { clearError: clearCheckoutError } = checkout;

  // Stable between taps, so the memoised grid re-renders only when the mode or the line count changes.
  const handleProductTap = useCallback(
    (product: Product) => {
      unlockAudio();
      // The weight at this instant: later readings never change the line or the merma.
      const reading = scale.getSnapshot();
      const check = spoilageActive ? checkScaleWeight(reading) : checkWeighing(reading, product.current_retail_price_per_kg);
      if (!check.ok) {
        playErrorTone();
        showNotice(weighingNotice(check));
        return;
      }
      clearNotice();
      if (spoilageActive) {
        confirmSpoilage(product, check.grams);
        return;
      }
      if (lineCount >= MAX_TICKET_LINES) {
        playErrorTone();
        showNotice({ tone: "error", text: `Máximo ${MAX_TICKET_LINES} líneas por ticket. Cobra y empieza otro.` });
        return;
      }
      const price = product.current_retail_price_per_kg;
      dispatch({ type: "add", line: { line_id: randomUuid(), product_id: product.id, name: product.name, grams: check.grams, price_per_kg: price } });
      playAddChime();
      flashProduct(product.id);
      clearCheckoutError();
    },
    [scale, spoilageActive, confirmSpoilage, lineCount, showNotice, clearNotice, flashProduct, clearCheckoutError],
  );

  const handleCheckout = async () => {
    unlockAudio();
    const result = await checkout.charge(ticket.lines, payment);
    if (!result.charged) return;
    dispatch({ type: "removeMany", lineIds: result.lineIds });
    setPayment("cash");
  };

  const toggleSpoilage = () => {
    unlockAudio();
    clearNotice();
    spoilage.toggle();
  };

  const handleSpoilageRecorded = (result: SpoilageResponse, target: SpoilageTarget) => {
    // Local stock now; the Realtime INSERT with the same ledger id is then skipped.
    catalog.applyLedger(spoilageLedgerEvent({ shop_id: shopId, product_id: target.product.id, grams: target.grams }, result));
    playAddChime();
    showToast(spoilageRecordedMessage(target, result));
    spoilage.finish();
  };

  return (
    <div className={cn("flex h-dvh flex-col overflow-hidden bg-canvas text-ink", TICKET_SIZE)}>
      <PosTopBar
        shopId={shopId}
        shopName={displayShopName(shops, shopId)}
        scale={scale}
        queue={queue}
        tab={tab}
        onTabChange={setTab}
        onOpenScaleSettings={() => setSettingsOpen(true)}
        spoilageActive={spoilageActive}
        onToggleSpoilage={toggleSpoilage}
        demo={demo}
        catalogError={catalog.syncError}
        neverLoaded={initialLoadFailed && catalog.lastSyncAt === null}
      />
      <ScaleSimulatorPanel controller={scale} demo={demo} />

      {tab === "venta" ? (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <SaleView
            products={catalog.products}
            inventory={catalog.inventory}
            shopId={shopId}
            category={category}
            onCategoryChange={setCategory}
            popular={popular}
            spoilageActive={spoilageActive}
            onExitSpoilage={toggleSpoilage}
            notice={notice}
            flashProductId={flashProductId}
            onSelect={handleProductTap}
            neverLoaded={initialLoadFailed && catalog.lastSyncAt === null}
          />
          <TicketPanel
            className={TICKET_PANEL_CLASS}
            lines={ticket.lines}
            total={ticketTotal(ticket.lines)}
            payment={payment}
            onPaymentChange={setPayment}
            onRemove={(lineId) => dispatch({ type: "remove", lineId })}
            onClear={() => dispatch({ type: "clear" })}
            onCheckout={() => void handleCheckout()}
            checkingOut={checkout.checkingOut}
            paidAmount={checkout.paidAmount}
            error={checkout.error}
            storageWarning={queue.storage === "memory"}
            // Over the ticket header from lg, so no product tile sits under it and swallows a tap.
            toast={<Toast text={toast} onDismiss={clearToast} placement="ticket-header" />}
          />
        </div>
      ) : (
        <StockHub
          products={catalog.products}
          inventory={catalog.inventory}
          transfers={catalog.transfers}
          shopId={shopId}
          shops={shops}
          mode={catalog.mode}
          onTransferRequested={showToast}
        />
      )}

      {settingsOpen && <ScaleSettingsModal controller={scale} onClose={() => setSettingsOpen(false)} />}

      {spoilage.target && (
        <SpoilageConfirmModal
          key={spoilage.target.eventId}
          target={spoilage.target}
          shopId={shopId}
          shops={shops}
          online={queue.online}
          onClose={spoilage.cancel}
          onRecorded={handleSpoilageRecorded}
        />
      )}

      {/* "Venta" draws its toast inside the ticket panel; "Otras tiendas" has no ticket. */}
      {tab !== "venta" && <Toast text={toast} onDismiss={clearToast} placement="bottom" />}
    </div>
  );
}
