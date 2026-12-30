"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { CopyLine } from "@/components/offline/CopyLine";
import { TillCopy } from "@/components/offline/TillCopy";
import { useCopyOf } from "@/components/offline/useKeepCopy";
import { Notice } from "@/components/ui/Notice";
import { Toast, TOAST_MS, UNDO_MS, type ToastLine } from "@/components/ui/Toast";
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
import { isSessionError } from "@/lib/client/request";
import { FeaturesProvider, useTillFeatures } from "@/lib/features/client";
import type { FeatureKey } from "@/lib/features/registry";
import { formatInt } from "@/lib/money";
import { isOn, paymentMethodsOn } from "@/lib/features/resolve";
import { tillProducts } from "@/lib/features/till";
import { getBrowserOutbox, type Entry } from "@/lib/offline/outbox";
import { chargedText, queuePill } from "@/lib/offline/sync-status";
import { randomUuid } from "@/lib/pos/device";
import { opensOnPrices } from "@/lib/closing/prices";
import { CLOSING_STEPS, type ClosingStepId } from "@/lib/closing/types";
import { mendOf } from "@/lib/pos/pending-words";
import { offerOf } from "@/lib/pos/sale-items";
import { EMPTY_TICKET, isUnitLine, lineOfUnits, MAX_LINE_UNITS, MAX_TICKET_LINES, ticketReducer, ticketTotal, type UnitLine } from "@/lib/pos/ticket";
import { soldByUnit } from "@/lib/pos/unit-stock";
import type { TillPoll } from "@/lib/pos/till-poll";
import { checkWeighing, type WeighingCheck } from "@/lib/pos/weighing";
import { Weighing } from "@/lib/pos/weighing-guard";
import type { Shop } from "@/lib/shops";
import { cashDoor } from "./closing/cash/door";
import { ClosingShell, type ClosingStart } from "./closing/ClosingShell";
import { STEP_FEATURES, STEPS } from "./closing/steps";
import { UnfinishedLine } from "./closing/UnfinishedLine";
import { PosTopBar, type PosTab } from "./PosTopBar";
import { pricesDoor } from "./prices/door";
import { PricesWaiting } from "./prices/PricesWaiting";
import { SaleView, type TapNotice } from "./SaleView";
import type { SaleTab } from "./sale-tabs";
import { ScaleSettingsModal } from "./ScaleSettingsModal";
import { ScaleSimulatorPanel, ShortScreenWeights } from "./ScaleSimulatorPanel";
import { displayShopName } from "./shop-display-name";
import { ClockNotice } from "./pending/ClockNotice";
import { StockHub } from "./StockHub";
import { SyncStatus } from "./SyncStatus";
import { TicketPanel } from "./TicketPanel";
import { TillProvider } from "./till-context";
import { TillOff } from "./TillOff";
import { WasteSheet } from "./waste/WasteSheet";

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
  role?: "staff" | "owner";
  /** The id of the owner's session, in his own. */
  ownerSession?: string;
  /** The page was opened on "Cerrar tienda" (?cerrar=…&paso=…). */
  closing?: ClosingStart;
  /** The owner came from Cierre to look at a day: only its closing is shown, and this is the way back. */
  backTo?: string;
}

const isStep = (kind: string): kind is ClosingStepId => (CLOSING_STEPS as readonly string[]).includes(kind);

/**
 * The ticket's size, set once on the till's root: a 24rem (xl: 26rem) column beside the product
 * grid from lg, a bottom panel at most 48dvh tall below lg. The ticket and the toast both read it.
 */
const TICKET_SIZE = "[--ticket-w:24rem] [--ticket-max-h:48dvh] xl:[--ticket-w:26rem]";
const TICKET_PANEL_CLASS =
  "max-h-(--ticket-max-h) border-t tall:lg:max-h-none tall:lg:w-(--ticket-w) tall:lg:shrink-0 tall:lg:border-l tall:lg:border-t-0 short:sticky short:bottom-0 short:z-20 short:max-h-none big-text:max-h-none big-text:w-full big-text:border-t big-text:border-l-0";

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
export function PosTerminal({ shopId, shops, initial, popular, initialLoadFailed, demo = false, role = "staff", ownerSession, closing, backTo }: PosTerminalProps) {
  const scale = useSerialScale(demo);
  const sales = useSaleQueue();
  const catalog = useLiveCatalog(initial, shopId, backTo === undefined ? undefined : (closing?.day ?? undefined));
  /** Opened without a network, and nothing newer has come since. */
  const opened = useCopyOf(initial.server_time);
  const copy = catalog.lastSyncAt === null ? opened : null;
  const signedOut = sales.authError || (catalog.syncError !== null && isSessionError(catalog.syncError));
  // Then there is no network, also where the browser has not noticed: one page must not say two things.
  const queue = copy === null || signedOut ? sales : { ...sales, online: false, pill: queuePill(sales, false) };
  const checkout = useCheckout(queue, shopId);
  const spoilage = useSpoilageMode();

  /** The tab the person chose; null until one is chosen. */
  const [tab, setTab] = useState<PosTab | null>(closing ? "cerrar" : null);
  /** Where "Cerrar tienda" opens; `no` makes each opening a new one. */
  const [countingUnits, setCountingUnits] = useState(false);
  const [closingStart, setClosingStart] = useState<ClosingStart & { no: number }>({ day: null, part: null, ...closing, no: 0 });
  const [stepOpen, setStepOpen] = useState(false);
  /** The evening it is about; true = today's. */
  const [moneyOpen, setMoneyOpen] = useState<string | boolean>(false);
  /** Merma was opened from "Cerrar tienda": there is more than one thing to throw away, and it stays on. */
  const [binning, setBinning] = useState(false);
  const [category, setCategory] = useState<SaleTab>("top");
  // Decided once, as the page opens: nothing moves under somebody's hands when a price arrives or the evening begins.
  const [pricesFirst] = useState(() => opensOnPrices(initial.closing?.prices?.length ?? 0, new Date(initial.server_time ?? Date.now())));
  const [ticket, dispatch] = useReducer(ticketReducer, EMPTY_TICKET);
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [notice, showNotice, clearNotice] = useTransient<TapNotice>(3_500);
  const [toast, showToast, clearToast] = useTransient<ToastLine>(TOAST_MS);
  const sayStays = useCallback(() => showToast({ offline: STAYS_OFFLINE }), [showToast]);
  const [flashProductId, flashProduct] = useTransient<string>(700);
  // One line per weighing: a double tap on the same product is ignored (see Weighing).
  const [weighing] = useState(() => new Weighing());
  useEffect(() => scale.subscribe(() => weighing.observe(scale.getSnapshot().grams)), [scale, weighing]);
  const lines = ticket.lines;
  const lineCount = lines.length;
  const { open: openWaste } = spoilage;
  const { clearError: clearCheckoutError } = checkout;

  // The owner's switches ("Funciones"): a change waits for the ticket or merma in progress.
  const features = useTillFeatures(catalog.features, lineCount > 0 || checkout.checkingOut || spoilage.target !== null || stepOpen || moneyOpen !== false);
  const on = (key: FeatureKey) => isOn(features, key, shopId);
  const tillOn = on("till");
  const wasteOn = on("waste");
  const stockOn = on("other_shop_stock");
  // With the till off the product screen is the merma: there is nothing to sell.
  const spoilageActive = wasteOn && (!tillOn || spoilage.active);
  const pricesOn = pricesDoor !== null && !tillOn && on("scale_price_list");
  const closeOn = on("close_shop") || backTo !== undefined;
  /** What this tablet is for: the first of these that is on. */
  const home: PosTab | null = tillOn || wasteOn ? "venta" : stockOn ? "stock" : pricesOn ? "precios" : closeOn ? "cerrar" : null;
  const there: Record<PosTab, boolean> = { venta: tillOn || wasteOn, stock: stockOn, precios: pricesOn, cerrar: closeOn };
  // A shop on its own scale with prices to key in opens on them by day (pricesFirst). Else the public demo shows off
  // the evening where nothing is sold: its Tienda 3 opens on "Cerrar tienda" (decision 45).
  const opening: PosTab = pricesFirst && pricesOn && backTo === undefined ? "precios" : demo && !tillOn && closeOn ? "cerrar" : "venta";
  const shownTab: PosTab = there[tab ?? opening] ? (tab ?? opening) : (home ?? "venta");
  const moneyOn = cashDoor !== null && on(cashDoor.feature);
  const offersOn = on("offers");
  const packagedOn = on("packaged_goods");
  const products = useMemo(() => tillProducts(catalog.products, packagedOn, offersOn), [packagedOn, offersOn, catalog.products]);
  const transfers = useMemo(() => (packagedOn ? catalog.transfers : catalog.transfers.filter((t) => t.grams_amount !== null)), [packagedOn, catalog.transfers]);
  // A tab that has gone (offers or packaged goods switched off) leaves the whole list.
  const gone = (category === "Ofertas" && !offersOn) || (category === "Envasados" && !products.some(soldByUnit));
  const shownCategory: SaleTab = gone ? "Todo" : category;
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
      // Waste needs no scale: the sheet takes its weight, or it is typed.
      if (spoilageActive) {
        clearNotice();
        openWaste(product);
        return;
      }
      // One tap is one unit: the scale is not read and nothing is asked.
      if (soldByUnit(product)) {
        if (!tillOn) return;
        const refuse = (text: string) => {
          playErrorTone();
          showNotice({ tone: "error", text });
        };
        const price = product.unit_price ?? 0;
        if (!(price > 0)) return refuse("Producto sin precio: avisa al encargado.");
        const offer = offerOf(product);
        const open = lineOfUnits(lines, { product_id: product.id, unit_price: price, offer });
        if (open && open.units >= MAX_LINE_UNITS) return refuse(`Máximo ${formatInt(MAX_LINE_UNITS)} unidades por línea.`);
        if (!open && lineCount >= MAX_TICKET_LINES) return refuse(`Máximo ${MAX_TICKET_LINES} líneas por ticket. Cobra y empieza otro.`);
        clearNotice();
        dispatch({ type: "addUnit", line: { line_id: randomUuid(), product_id: product.id, name: product.name, unit_price: price, offer } });
        playAddChime();
        flashProduct(product.id);
        clearCheckoutError();
        return;
      }
      // The weight at this instant: later readings never change the line. A simulated one only with the simulator switched on.
      const check = checkWeighing(scale.getSnapshot(), product.current_retail_price_per_kg, { simulator: simulatorOn });
      if (!check.ok) {
        playErrorTone();
        showNotice(weighingNotice(check));
        return;
      }
      clearNotice();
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
    [scale, weighing, spoilageActive, tillOn, simulatorOn, openWaste, lines, lineCount, showNotice, clearNotice, flashProduct, clearCheckoutError],
  );
  // "Añadir otra vez" goes with its line: once charged, emptied or removed there is nothing to repeat.
  const repeated = notice?.again?.id;
  const tapNotice = repeated !== undefined && !lines.some((l) => l.product_id === repeated) ? null : notice;

  const handleCheckout = async () => {
    unlockAudio();
    const result = await checkout.charge(ticket.lines, method);
    if (!result.charged) return;
    dispatch({ type: "charged", lines: result.lines });
    setPayment("cash");
  };

  /** "+" on a line is a tap on its product: with another price by now it starts a second line. */
  const moreUnits = (line: UnitLine) => {
    const product = products.find((p) => p.id === line.product_id);
    if (product && soldByUnit(product)) handleProductTap(product);
    else dispatch({ type: "addUnit", line: { line_id: randomUuid(), product_id: line.product_id, name: line.name, unit_price: line.unit_price, offer: line.offer } });
  };
  const flashUnits = lines.reduce((sum, l) => sum + (isUnitLine(l) && l.product_id === flashProductId ? l.units : 0), 0);

  const toggleSpoilage = () => {
    unlockAudio();
    clearNotice();
    setBinning(false);
    spoilage.toggle();
  };

  const undoWaste = async (id: string) => {
    const undone = await getBrowserOutbox().forShop(shopId).undo(id);
    showToast(undone ? "Deshecho: no se ha apuntado." : "Ya está guardado. El encargado puede anularlo.");
  };

  const handleWasteStored = (id: string, text: string, held: boolean) => {
    const line = `Apuntado: ${text}`;
    if (held) showToast({ text: line, key: { label: "Deshacer", onPress: () => void undoWaste(id) } }, UNDO_MS);
    else showToast(line);
    if (binning) spoilage.cancel();
    else spoilage.finish();
  };

  const openClosing = (start: ClosingStart = { day: null, part: null }) => {
    setClosingStart((last) => ({ ...start, no: last.no + 1 }));
    setTab("cerrar");
  };
  const openWasteScreen = () => {
    clearNotice();
    setTab("venta");
    setBinning(true);
    if (tillOn && !spoilage.active) spoilage.toggle();
  };

  /** A refused entry is put right in its own form: waste in the sheet, while its product is still on sale, a step's in its step. */
  const wayToCorrect = (entry: Entry) => {
    const { event } = entry;
    if (isStep(event.kind) && event.shop_id === shopId && closeOn && mendOf(entry) === "correct") {
      const part = event.kind;
      return STEPS.some((s) => s.id === part) && on(STEP_FEATURES[part]) ? () => openClosing({ day: event.day, part, entry }) : undefined;
    }
    if (event.kind !== "waste" || event.shop_id !== shopId || !wasteOn || mendOf(entry) !== "correct") return undefined;
    const product = products.find((p) => p.id === event.payload.product_id);
    return product && (() => openWaste(product, entry));
  };

  // Around every screen, also the one of a till that is off: what waits on the tablet is sent from there too.
  const inTill = (screen: ReactNode) => (
    <FeaturesProvider overrides={features} shopId={shopId}>
      <TillProvider shopId={shopId} shopName={displayShopName(shops, shopId)} products={products} scale={scale} catalog={catalog} sales={queue} serverTime={initial.server_time} ownerSession={ownerSession}>
        {screen}
        <TillCopy shopId={shopId} on={isOn(features, "offline_pages")} staff={role === "staff"} sells={tillOn} catalog={catalog} copy={copy} />
      </TillProvider>
    </FeaturesProvider>
  );

  // Nothing left for this tablet: it says so, and keeps sending the sales charged before.
  if (home === null) {
    return inTill(
      <>
        <TillOff shopId={shopId} shopName={displayShopName(shops, shopId)} queue={queue} onStay={sayStays} />
        <Toast text={toast} onDismiss={clearToast} placement="bottom" />
      </>,
    );
  }

  if (shownTab === "cerrar") {
    return inTill(
      <div data-till className={cn("flex min-h-dvh flex-col bg-canvas text-ink tall:h-dvh tall:overflow-hidden", TICKET_SIZE)}>
        {!demo && <ClockNotice />}
        <CopyLine dated copy={copy} lead={signedOut ? "Sesión caducada" : undefined} />
        <ClosingShell
          key={closingStart.no}
          say={showToast}
          start={closingStart}
          actor={role}
          tillOn={tillOn}
          demo={demo}
          openTicket={ticketTotal(ticket.lines)}
          status={<SyncStatus queue={queue} shopId={shopId} catalogError={catalog.syncError} neverLoaded={initialLoadFailed && catalog.lastSyncAt === null} onStay={sayStays} onCorrect={wayToCorrect} />}
          onLeave={home === "cerrar" ? null : () => setTab(home ?? "venta")}
          backTo={backTo}
          onWaste={wasteOn ? openWasteScreen : null}
          onMoney={moneyOn ? setMoneyOpen : null}
          onStay={sayStays}
          onBusy={setStepOpen}
          prices={pricesOn && backTo === undefined ? <PricesWaiting onOpen={() => setTab("precios")} /> : null}
        />
        {moneyOpen && moneyOn && cashDoor && <cashDoor.Dialog day={typeof moneyOpen === "string" ? moneyOpen : undefined} onClose={() => setMoneyOpen(false)} say={showToast} />}
        <Toast text={toast} onDismiss={clearToast} placement="bottom" />
      </div>,
    );
  }

  return inTill(
    // Under 600 px high the page scrolls: a fixed frame would leave no room for the products.
    // With very large text the header alone takes most of the screen: there too the page scrolls (globals.css, "big-text").
    <div data-till className={cn("flex min-h-dvh flex-col bg-canvas text-ink tall:h-dvh tall:overflow-x-hidden tall:overflow-y-auto", TICKET_SIZE)}>
      {!countingUnits && (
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
        onCorrect={wayToCorrect}
        onMoney={moneyOn ? () => setMoneyOpen(true) : null}
        onCloseShop={closeOn ? () => openClosing() : null}
      />
      )}
      {pricesOn && shownTab !== "precios" && !countingUnits && <PricesWaiting onOpen={() => setTab("precios")} />}
      {closeOn && !countingUnits && <UnfinishedLine tillOn={tillOn} onFinish={(day) => openClosing({ day, part: null })} />}
      {/* A visitor's clock is his own affair. */}
      {!demo && <ClockNotice />}
      <CopyLine dated copy={copy} lead={signedOut ? "Sesión caducada" : undefined} />
      {/* Nothing is weighed on "Otras tiendas": only the real shop's warning stays there. */}
      {!countingUnits && <ScaleSimulatorPanel controller={scale} demo={demo} controls={shownTab === "venta"} />}
      {/* On the product screen the merma banner says it (SaleView). */}
      {!tillOn && shownTab !== "venta" && !countingUnits && (
        <div className="mx-3 mt-3">
          <Notice tone="info">La caja está apagada en esta tablet: aquí no se vende.</Notice>
        </div>
      )}

      {/* What "big-text" is measured against. */}
      <div className="@container/page flex min-h-0 flex-1 flex-col">
      {shownTab === "venta" ? (
        <div className="flex min-h-0 flex-1 flex-col tall:lg:flex-row big-text:flex-none big-text:flex-col">
          <SaleView
            products={products}
            inventory={catalog.inventory}
            units={catalog.units}
            notCurrent={catalog.notCurrent}
            flashUnits={flashUnits}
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
              onMore={moreUnits}
              onLess={(lineId) => dispatch({ type: "lessUnit", lineId })}
              unitsTab={shownCategory === "Envasados"}
              onClear={() => {
                weighing.reset();
                dispatch({ type: "clear" });
              }}
              onCheckout={() => void handleCheckout()}
              checkingOut={checkout.checkingOut}
              paidAmount={checkout.paidAmount}
              paidMethod={checkout.paidMethod}
              waste={spoilageActive}
              savedText={chargedText(queue, queue.online)}
              error={checkout.error}
              storageWarning={queue.storage === "memory"}
              // Over the ticket header from lg, so no product tile sits under it and swallows a tap.
              // Stacked under the products (big-text) the ticket's header may be out of sight: the toast stays at the bottom.
              toast={<Toast text={toast} onDismiss={clearToast} placement="ticket-header" className="big-text:fixed big-text:inset-auto big-text:inset-x-0 big-text:bottom-4" />}
            />
          )}
        </div>
      ) : shownTab === "precios" && pricesDoor ? (
        <pricesDoor.Screen say={showToast} />
      ) : (
        <StockHub
          products={products}
          popular={popular}
          inventory={catalog.inventory}
          units={catalog.units}
          notCurrent={catalog.notCurrent}
          transfers={transfers}
          shopId={shopId}
          shops={shops}
          mode={catalog.mode}
          // Also when the network goes with the page open: then nothing "is updated every few seconds".
          old={copy !== null || !queue.online || catalog.syncError?.code === "NETWORK"}
          onTransferRequested={showToast}
          onCounting={setCountingUnits}
        />
      )}
      </div>

      {settingsOpen && <ScaleSettingsModal controller={scale} onClose={() => setSettingsOpen(false)} />}

      {moneyOpen && moneyOn && cashDoor && <cashDoor.Dialog onClose={() => setMoneyOpen(false)} say={showToast} />}

      {spoilage.target && <WasteSheet key={spoilage.target.id} target={spoilage.target} simulator={simulatorOn} onClose={spoilage.cancel} onStored={handleWasteStored} />}

      {/* The sale draws its toast inside the ticket panel; the merma of a till that is off and "Otras tiendas" have no ticket. */}
      {!(tillOn && shownTab === "venta") && <Toast text={toast} onDismiss={clearToast} placement="bottom" />}
    </div>,
  );
}
