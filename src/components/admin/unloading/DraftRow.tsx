"use client";

import { ChevronRight } from "lucide-react";
import { ProductTile } from "@/components/product/ProductTile";
import { Badge } from "@/components/ui/Badge";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { Toggle } from "@/components/ui/Toggle";
import { eur, keepTogether, kg } from "@/lib/admin/figures";
import { crateSplit, deliveryLabel, draftImageUrl, type ResolvedDraft } from "@/lib/admin/drafts";
import { beforeSentence, changeWords, costChange, isCostJump } from "@/lib/admin/last-purchase";
import { rateQuestion } from "@/lib/admin/rates";
import {
  applyPreset,
  isLowMarkup,
  isPresetActive,
  normalizeMarkupInput,
  normalizePriceInput,
  lossSentence,
  shareWords,
  PRICING_ISSUE_MESSAGES,
  setMarkup,
  setPrice,
  validatePricing,
  type PricingState,
} from "@/lib/admin/pricing";
import { cn } from "@/lib/cn";
import type { IvaRate } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { searchText } from "@/lib/day-close/view";
import { formatInt, formatPercent, formatPercentWhole, LOW_MARKUP_THRESHOLD_PERCENT, MARKUP_PRESETS, toCents } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { TOGGLE_IN_COLUMN } from "../toggle-in-column";
import { RateChooser } from "./RateChooser";
import { RowField } from "./RowField";

export interface DraftRowProps {
  draft: ResolvedDraft;
  shops: readonly Shop[];
  /** Say on the row which delivery it came with: only when there is more than one. */
  withDelivery: boolean;

  /** The Madrid day: a delivery of today is named without its date. */
  today: string;
  onIva: (rate: IvaRate) => void;
  /** The product's name was tapped: show the sum of its price. */
  onOpen: (invoiceLineId: string) => void;
  onPricingChange: (invoiceLineId: string, next: PricingState) => void;
  onPromoChange: (invoiceLineId: string, isPromo: boolean) => void;
  onCorrect: (invoiceLineId: string) => void;
}

/**
 * The columns of a row and of the header over it. Two lines from md, one from 1400 px, where
 * every control keeps its 64 px: picture, name, cost, crates, presets, margin, price, OFERTA.
 */
export const DRAFT_GRID = cn(
  "md:grid md:grid-cols-[6rem_minmax(0,1fr)_6.5rem_7.5rem_5.5rem] md:gap-x-3",
  "lg:grid-cols-[7.5rem_minmax(0,1fr)_7.5rem_8.5rem_7rem] lg:gap-x-4",
  "min-[87.5rem]:grid-cols-[7.5rem_minmax(0,1fr)_6rem_8rem_15rem_7.5rem_8.5rem_5.5rem]",
);
/** Where each control stands on the second line, and on the only one. */
export const DRAFT_CELL = {
  presets: "md:col-start-2 md:row-start-2 min-[87.5rem]:col-start-5 min-[87.5rem]:row-start-1",
  margin: "md:col-start-3 md:row-start-2 min-[87.5rem]:col-start-6 min-[87.5rem]:row-start-1",
  price: "md:col-start-4 md:row-start-2 min-[87.5rem]:col-start-7 min-[87.5rem]:row-start-1",
  offer: "md:col-start-5 md:row-start-1 min-[87.5rem]:col-start-8",
} as const;

/** The messages of the issues of one field, or undefined when it has none. */
function issueOf(pricing: PricingState, field: "MARKUP" | "PRICE"): string | undefined {
  const own = validatePricing(pricing).filter((i) => i.startsWith(field));
  return own.length > 0 ? own.map((i) => PRICING_ISSUE_MESSAGES[i]).join(" ") : undefined;
}

function OnSale({ pricing, className }: { pricing: PricingState; className?: string }) {
  const share = shareWords(pricing);
  return share === null ? null : <p className={cn("num text-sm text-ink-muted", className)}>{share}</p>;
}

/** One product waiting for its price: what it cost, where its crates are, and the price it will have. */
export function DraftRow({ draft, shops, withDelivery, today, onIva, onOpen, onPricingChange, onPromoChange, onCorrect }: DraftRowProps) {
  const { line, pricing } = draft;
  const offers = useFeature("offers");
  const purchaseCheck = useFeature("purchase_check");
  const id = line.invoice_line_id;
  const change = (next: PricingState) => onPricingChange(id, next);
  const cost = eur(toCents(line.cost_per_kg));
  const crates = `${formatInt(line.crates_unloaded)} de ${formatInt(line.crates_bought)}`;
  const inShops = line.product_is_active ? `En tienda, a ${eur(toCents(line.product_current_price_per_kg))} €/kg.` : "Producto nuevo.";
  // The invoice's own words help to check the product only when they say something else.
  const invoiceName = line.raw_product_name && searchText(line.raw_product_name) !== searchText(line.product_name) ? line.raw_product_name : null;
  const goods = `${inShops} ${kg(line.total_weight_grams)} kg.${line.crates_unloaded > 0 ? ` ${crateSplit(line, shops)}.` : ""}`;
  // A delivery of today needs no date: it would be the same in every row.
  const delivery = deliveryLabel(line);
  const origin = [
    line.brand_name ? `Marca ${line.brand_name}.` : "",
    invoiceName === null ? "" : `En la factura: ${invoiceName}.`,
    !withDelivery ? "" : `${line.invoice_date === today ? delivery.slice(0, delivery.lastIndexOf(", del ")) : delivery}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const last = purchaseCheck ? line.last_purchase : null;
  const percent = last ? costChange(line.cost_per_kg, last.cost_per_kg) : null;
  const moved = changeWords(percent);
  const lowMargin = isLowMarkup(pricing) && validatePricing(pricing).length === 0;
  const loss = validatePricing(pricing).length === 0 ? lossSentence(pricing) : null;
  // One amber thing a row: "Revisar", else the margin, else the cost that moved.
  const amberMove = isCostJump(percent) && !line.needs_review && !lowMargin;
  const rate = pricing.iva !== null && pricing.iva !== 4 ? `IVA ${formatPercent(pricing.iva)}` : null;
  const question = draft.rateAnswered ? null : rateQuestion(line);
  const first = purchaseCheck && !line.last_purchase && line.product_is_active ? "Primera compra." : "";

  return (
    <article aria-labelledby={`${id}-name`} className={cn("grid grid-cols-[4rem_minmax(0,1fr)_6rem] items-start gap-2 border-t border-line px-3 py-2 md:px-4", DRAFT_GRID)}>
      <ProductTile
        size="thumb"
        name={line.product_name}
        category={line.category_bracket}
        imageUrl={draftImageUrl(line)}
        className="rounded-card border border-line max-md:self-center md:row-span-2 min-[87.5rem]:row-span-1"
      />

      <div className="min-w-0 max-md:contents md:relative">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 max-md:relative max-md:min-h-16 max-md:content-center">
          <h4 className="min-w-0 leading-6 font-semibold wrap-break-word">
            {/* The whole text block is the key: the stretched layer covers it. */}
            <button type="button" aria-label={`${line.product_name}: cómo sale su precio`} onClick={() => onOpen(id)} className="text-left font-semibold after:absolute after:inset-0 after:rounded-key">
              <span id={`${id}-name`}>{line.product_name}</span>
              <ChevronRight className="ml-0.5 inline size-5 align-text-bottom text-ink-muted" aria-hidden />
            </button>
          </h4>
          {line.needs_review && <Badge tone="warn">Revisar</Badge>}
        </div>
        <p className="num text-sm wrap-break-word text-ink-muted max-md:order-1 max-md:col-span-full">
          <span className="md:hidden">
            Coste, {cost} €/kg{moved !== null && <span className={amberMove ? "text-warn-ink" : undefined}>, {moved}</span>}
            {rate !== null && `, ${rate}`}.{" "}
          </span>
          {/* Between md and xl the date of the last purchase is in the sum only. */}
          {last && moved !== null && <span className="md:max-xl:hidden">{keepTogether(beforeSentence(last, line))} </span>}
          {first && `${first} `}
          {keepTogether([goods, origin].filter(Boolean).join(" "))}
        </p>
      </div>

      <div className="num flex min-h-16 flex-col items-end justify-center pr-3.25 max-md:hidden">
        <p className="leading-6 font-semibold">
          <span className="sr-only">Coste, €/kg: </span>
          {cost}
        </p>
        {moved !== null && <p className={cn("text-sm leading-5 whitespace-nowrap", amberMove ? "font-semibold text-warn-ink" : "text-ink-muted")}>{moved}</p>}
        {rate !== null && <p className="text-sm leading-5 whitespace-nowrap text-ink-muted">{rate}</p>}
      </div>

      {line.events.length > 0 ? (
        <button
          type="button"
          onClick={() => onCorrect(id)}
          className="num flex min-h-16 flex-col items-end justify-center rounded-key border border-line bg-surface px-3 shadow-key transition-transform duration-75 active:scale-[0.98] active:bg-canvas active:shadow-none"
        >
          <span className="font-semibold">
            {crates}
            <span className="sr-only"> cajas descargadas. </span>
          </span>
          <span className="text-sm text-ink-muted">
            Corregir<span className="sr-only"> las cajas de {line.product_name}</span>
          </span>
        </button>
      ) : (
        <p className="num flex min-h-16 flex-col items-end justify-center pr-3.25 font-semibold">
          <span className="sr-only">Cajas descargadas: </span>
          {crates}
          <span aria-hidden className="text-sm font-normal text-ink-muted md:hidden">
            cajas
          </span>
        </p>
      )}

      <div role="group" aria-label="Márgenes rápidos" className={cn(segmentGroupClass({ fullWidth: true }), "max-md:order-2 max-md:col-span-full [&>button]:px-1 max-lg:[&>button]:text-sm", DRAFT_CELL.presets)}>
        {MARKUP_PRESETS.map((preset) => {
          const active = pricing.iva !== null && isPresetActive(pricing, preset.value);
          return (
            <button key={preset.value} type="button" aria-pressed={active} disabled={pricing.iva === null} onClick={() => change(applyPreset(pricing, preset.value))} className={segmentClass({ selected: active, fullWidth: true })}>
              <span className="num text-center leading-5">{preset.label}</span>
            </button>
          );
        })}
      </div>

      <div className="max-md:order-3 max-md:col-span-full max-md:grid max-md:grid-cols-[1fr_1fr_4.5rem] max-md:items-start max-md:gap-2 md:contents">
        <div className={cn("flex min-w-0 flex-col gap-1", DRAFT_CELL.margin)}>
          <RowField
            id={`${id}-markup`}
            label={
              <>
                Margen<span className="sr-only"> sobre coste</span> (%)
              </>
            }
            value={pricing.markupInput}
            onValueChange={(raw) => change(setMarkup(pricing, raw))}
            onBlur={() => change(normalizeMarkupInput(pricing))}
            error={issueOf(pricing, "MARKUP")}
            note={loss ?? (lowMargin ? `Por debajo del ${formatPercentWhole(LOW_MARKUP_THRESHOLD_PERCENT)}` : undefined)}
            unknown={pricing.iva === null}
          />
          {/* On phones the share of the sale is in the sum. */}
          <OnSale pricing={pricing} className="text-right max-[87.49rem]:hidden" />
        </div>
        <RowField
          id={`${id}-price`}
          label={
            <>
              Precio<span className="sr-only"> de venta</span> (€/kg)
            </>
          }
          value={pricing.priceInput}
          onValueChange={(raw) => change(setPrice(pricing, raw))}
          onBlur={() => change(normalizePriceInput(pricing))}
          error={issueOf(pricing, "PRICE")}
          unknown={pricing.iva === null}
          className={DRAFT_CELL.price}
        />
        {/* Between md and 1400 px the second line has room for it. */}
        <OnSale pricing={pricing} className="self-center max-md:hidden min-[87.5rem]:hidden md:col-start-5 md:row-start-2" />
        {offers && (
          <Toggle
            label="OFERTA"
            checked={draft.isPromo}
            onChange={(next) => onPromoChange(id, next)}
            className={cn(TOGGLE_IN_COLUMN, DRAFT_CELL.offer)}
          />
        )}
      </div>

      {question && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-md:order-4 max-md:col-span-full md:col-span-4 md:col-start-2 md:row-start-3 min-[87.5rem]:col-span-7 min-[87.5rem]:row-start-2">
          <p className="num text-sm font-semibold">{keepTogether(question.text)}</p>
          <RateChooser label={`IVA de ${line.product_name}`} selected={question.selected} onChoose={onIva} className="w-72 max-sm:w-full" />
        </div>
      )}
    </article>
  );
}
