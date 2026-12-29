"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { Notice } from "@/components/ui/Notice";
import { Toast, TOAST_MS, type ToastLine } from "@/components/ui/Toast";
import { useCheckout } from "@/hooks/useCheckout";
import { STAYS_OFFLINE } from "@/hooks/useLeaveTill";
import { useLiveCatalog } from "@/hooks/useLiveCatalog";
import { useSaleQueue } from "@/hooks/useSaleQueue";
import { useSerialScale } from "@/hooks/useSerialScale";
import { useSpoilageMode } from "@/hooks/useSpoilageMode";
import { useTransient } from "@/hooks/useTransient";
import { playAddChime, playErrorTone, unlockAudio } from "@/lib/audio/chime";
import { cn } from "@/lib/cn";
import type { PaymentMethod, Product, ShopId } from "@/lib/contracts";
import { FeaturesProvider, useTillFeatures } from "@/lib/features/client";
import type { FeatureKey } from "@/lib/features/registry";
import { isOn, paymentMethodsOn } from "@/lib/features/resolve";
import { withoutOffers } from "@/lib/features/till";
import { chargedText } from "@/lib/offline/sync-status";
import { randomUuid } from "@/lib/pos/device";
import type { SpoilageResponse } from "@/lib/pos/schemas";
import { spoilageLedgerEvent, spoilageRecordedMessage, type SpoilageTarget } from "@/lib/pos/spoilage-client";
import { EMPTY_TICKET, MAX_TICKET_LINES, ticketReducer, ticketTotal } from "@/lib/pos/ticket";
import type { TillPoll } from "@/lib/pos/till-poll";
import { checkScaleWeight, checkWeighing, isScaleUnavailable, type WeighingCheck } from "@/lib/pos/weighing";
import { Weighing } from "@/lib/pos/weighing-guard";
import type { Shop } from "@/lib/shops";
import { PosTopBar, type PosTab } from "./PosTopBar";
import { SaleView, type TapNotice } from "./SaleView";
import type { SaleTab } from "./sale-tabs";
import { ScaleSettingsModal } from "./ScaleSettingsModal";
import { ScaleSimulatorPanel, ShortScreenWeights } from "./ScaleSimulatorPanel";
import { displayShopName } from "./shop-display-name";
import { SpoilageConfirmModal } from "./SpoilageConfirmModal";
import { StockHub } from "./StockHub";
import { TicketPanel } from "./TicketPanel";
import { TillProvider } from "./till-context";
import { TillOff } from "./TillOff";
import { TypedWeightModal } from "./TypedWeightModal";

export interface PosTerminalProps {
  shopId: ShopId;
  shops: readonly Shop[];
  initial: TillPoll;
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
const TICKET_PANEL_CLASS =
  "max-h-(--ticket-max-h) border-t tall:lg:max-h-none tall:lg:w-(--ticket-w) tall:lg:shrink-0 tall:lg:border-l tall:lg:border-t-0 short:sticky short:bottom-0 short:z-20 short:max-h-none";

/** Long enough to read why a second tap was ignored and to add it anyway. */
const REPEAT_NOTICE_MS = 6_000;

/** "Esperando peso estable", "Pon el producto" and "Muy poco peso" pass with the weight; the rest needs the cashier. */
function weighingNotice(check: Extract<WeighingCheck, { ok: false }>): TapNotice {
  const passing = check.problem === "unstable" || check.problem === "no-weight" || check.problem === "no-amount";
  return { tone: passing ? "warn" : "error", text: check.message };
}

/**
 * Touchscreen till for one shop (spec §S4 + §S6): live scale, product grid, ticket with
 * offline-safe checkout, merma and the multi-shop stock hub. This component only wires the
 * screens together; it never subscribes to scale readings (see useSerialScale).
 */
export function PosTerminal({ shopId, shops, initial, popular, initialLoadFailed, demo = false }: PosTerminalProps) {
  const scale = useSerialScale(demo);
  const queue = useSaleQueue();
  const catalog = useLiveCatalog(initial, shopId);
  const checkout = useCheckout(queue, shopId);
  const spoilage = useSpoilageMode();

  const [tab, setTab] = useState<PosTab>("venta");
  const [category, setCategory] = useState<SaleTab>("top");
  const [ticket, dispatch] = useReducer(ticketReducer, EMPTY_TICKET);
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** A merma waiting for a typed weight (no live scale). */
  const [typedFor, setTypedFor] = useState<Product | null>(null);
  const [notice, showNotice, clearNotice] = useTransient<TapNotice>(3_500);
  const [toast, showToast, clearToast] = useTransient<ToastLine>(TOAST_MS);
  const sayStays = useCallback(() => showToast({ offline: STAYS_OFFLINE }), [showToast]);
  const [flashProductId, flashProduct] = useTransient<string>(700);
  // One line per weighing: a double tap on the same product is ignored (see Weighing).
  const [weighing] = useState(() => new Weighing());
  useEffect(() => scale.subscribe(() => weighing.observe(scale.getSnapshot().grams)), [scale, weighing]);
  const lines = ticket.lines;
  const lineCount = lines.length;
  const { confirm: confirmSpoilage } = spoilage;
  const { clearError: clearCheckoutError } = checkout;

  // The owner's switches ("Funciones"): a change waits for the ticket or merma in progress.
  const features = useTillFeatures(catalog.features, lineCount > 0 || checkout.checkingOut || spoilage.target !== null || typedFor !== null);
  const on = (key: FeatureKey) => isOn(features, key, shopId);
  const tillOn = on("till");
  const wasteOn = on("waste");
  const stockOn = on("other_shop_stock");
  // With the till off the product screen is the merma: there is nothing to sell.
  const spoilageActive = wasteOn && (!tillOn || spoilage.active);
  const shownTab: PosTab = !stockOn ? "venta" : !tillOn && !wasteOn ? "stock" : tab;
  const offersOn = on("offers");
  const products = useMemo(() => (offersOn ? catalog.products : withoutOffers(catalog.products)), [offersOn, catalog.products]);
  const shownCategory: SaleTab = offersOn || category !== "Ofertas" ? category : "Todo";
  const methods = paymentMethodsOn(features, shopId);
  const method = methods.includes(payment) ? payment : (methods[0] ?? payment);
  const serialOn = on("scale");
  const simulatorOn = on("scale_simulator");
  // A layout effect, so it applies before the scale's start effect reconnects.
  useLayoutEffect(() => scale.allowSources({ serial: serialOn, simulator: simulatorOn }), [scale, serialOn, simulatorOn]);

  // Stable between taps, so the memoised grid re-renders only when the mode or the ticket changes.
  const handleProductTap = useCallback(
    (product: Product, again = false) => {
      unlockAudio();
      // The weight at this instant: later readings never change the line or the merma.
      const reading = scale.getSnapshot();
      // The one place a weight is accepted: a simulated one only with the simulator switched on.
      const allowed = { simulator: simulatorOn };
      const check = spoilageActive ? checkScaleWeight(reading, allowed) : checkWeighing(reading, product.current_retail_price_per_kg, allowed);
      if (!check.ok) {
        // A merma may be typed in kilos when no live scale is there; a sale never.
        if (spoilageActive && isScaleUnavailable(check)) {
          clearNotice();
          setTypedFor(product);
          return;
        }
        playErrorTone();
        showNotice(weighingNotice(check));
        return;
      }
      clearNotice();
      if (spoilageActive) {
        confirmSpoilage(product, check.grams);
        return;
      }
      if (!tillOn) return;
      if (lineCount >= MAX_TICKET_LINES) {
        playErrorTone();
        showNotice({ tone: "error", text: `Máximo ${MAX_TICKET_LINES} líneas por ticket. Cobra y empieza otro.` });
        return;
      }
      if (!again && weighing.has(product.id, lines)) {
        playErrorTone();
        const text = `${product.name} ya está en el ticket con este peso. No se ha añadido otra vez.`;
        showNotice({ tone: "warn", text, again: product }, REPEAT_NOTICE_MS);
        return;
      }
      const price = product.current_retail_price_per_kg;
      dispatch({ type: "add", line: { line_id: randomUuid(), product_id: product.id, name: product.name, grams: check.grams, price_per_kg: price } });
      weighing.add(product.id, check.grams);
      playAddChime();
      flashProduct(product.id);
      clearCheckoutError();
    },
    [scale, weighing, spoilageActive, tillOn, simulatorOn, confirmSpoilage, lines, lineCount, showNotice, clearNotice, flashProduct, clearCheckoutError],
  );
  // "Añadir otra vez" goes with its line: once charged, emptied or removed there is nothing to repeat.
  const repeated = notice?.again?.id;
  const tapNotice = repeated !== undefined && !lines.some((l) => l.product_id === repeated) ? null : notice;

  const handleCheckout = async () => {
    unlockAudio();
    const result = await checkout.charge(ticket.lines, method);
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

  // Around every screen, also the one of a till that is off: what waits on the tablet is sent from there too.
  const inTill = (screen: ReactNode) => (
    <FeaturesProvider overrides={features} shopId={shopId}>
      <TillProvider shopId={shopId} shopName={displayShopName(shops, shopId)} products={products} scale={scale} catalog={catalog} sales={queue} serverTime={initial.server_time}>
        {screen}
      </TillProvider>
    </FeaturesProvider>
  );

  // Nothing left for this tablet: it says so, and keeps sending the sales charged before.
  if (!tillOn && !wasteOn && !stockOn) {
    return inTill(
      <>
        <TillOff shopId={shopId} shopName={displayShopName(shops, shopId)} queue={queue} onStay={sayStays} />
        <Toast text={toast} onDismiss={clearToast} placement="bottom" />
      </>,
    );
  }

  return inTill(
    // Under 600 px high the page scrolls: a fixed frame would leave no room for the products.
    <div className={cn("flex min-h-dvh flex-col bg-canvas text-ink tall:h-dvh tall:overflow-hidden", TICKET_SIZE)}>
      <PosTopBar
        shopId={shopId}
        shopName={displayShopName(shops, shopId)}
        scale={scale}
        queue={queue}
        tab={shownTab}
        onTabChange={setTab}
        onOpenScaleSettings={() => setSettingsOpen(true)}
        spoilageActive={spoilageActive}
        onToggleSpoilage={toggleSpoilage}
        demo={demo}
        catalogError={catalog.syncError}
        neverLoaded={initialLoadFailed && catalog.lastSyncAt === null}
        onStay={sayStays}
      />
      {/* Nothing is weighed on "Otras tiendas": only the real shop's warning stays there. */}
      <ScaleSimulatorPanel controller={scale} demo={demo} controls={shownTab === "venta"} />
      {/* On the product screen the merma banner says it (SaleView). */}
      {!tillOn && shownTab !== "venta" && (
        <div className="mx-3 mt-3">
          <Notice tone="info">La caja está apagada en esta tablet: aquí no se vende.</Notice>
        </div>
      )}

      {shownTab === "venta" ? (
        <div className="flex min-h-0 flex-1 flex-col tall:lg:flex-row">
          <SaleView
            products={products}
            inventory={catalog.inventory}
            shopId={shopId}
            category={shownCategory}
            onCategoryChange={(next) => {
              clearNotice();
              setCategory(next);
            }}
            popular={popular}
            spoilageActive={spoilageActive}
            tillOff={!tillOn}
            onExitSpoilage={tillOn ? toggleSpoilage : undefined}
            notice={tapNotice}
            flashProductId={flashProductId}
            onSelect={handleProductTap}
            onAddAgain={(product) => handleProductTap(product, true)}
            lead={<ShortScreenWeights controller={scale} />}
            neverLoaded={initialLoadFailed && catalog.lastSyncAt === null}
          />
          {tillOn && (
            <TicketPanel
              className={TICKET_PANEL_CLASS}
              lines={ticket.lines}
              total={ticketTotal(ticket.lines)}
              payment={method}
              onPaymentChange={setPayment}
              onRemove={(lineId) => {
                const line = ticket.lines.find((l) => l.line_id === lineId);
                if (line) weighing.forget(line.product_id);
                dispatch({ type: "remove", lineId });
              }}
              onClear={() => {
                weighing.reset();
                dispatch({ type: "clear" });
              }}
              onCheckout={() => void handleCheckout()}
              checkingOut={checkout.checkingOut}
              paidAmount={checkout.paidAmount}
              savedText={chargedText(queue, queue.online)}
              error={checkout.error}
              storageWarning={queue.storage === "memory"}
              // Over the ticket header from lg, so no product tile sits under it and swallows a tap.
              toast={<Toast text={toast} onDismiss={clearToast} placement="ticket-header" />}
            />
          )}
        </div>
      ) : (
        <StockHub
          products={products}
          popular={popular}
          inventory={catalog.inventory}
          transfers={catalog.transfers}
          shopId={shopId}
          shops={shops}
          mode={catalog.mode}
          onTransferRequested={showToast}
        />
      )}

      {settingsOpen && <ScaleSettingsModal controller={scale} onClose={() => setSettingsOpen(false)} />}

      {typedFor && (
        <TypedWeightModal
          product={typedFor}
          onClose={() => setTypedFor(null)}
          onConfirm={(grams) => {
            setTypedFor(null);
            confirmSpoilage(typedFor, grams, true);
          }}
        />
      )}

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

      {/* The sale draws its toast inside the ticket panel; the merma of a till that is off and "Otras tiendas" have no ticket. */}
      {!(tillOn && shownTab === "venta") && <Toast text={toast} onDismiss={clearToast} placement="bottom" />}
    </div>,
  );
}
