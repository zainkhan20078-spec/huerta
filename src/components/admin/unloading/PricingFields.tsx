"use client";

import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { TextField } from "@/components/ui/TextField";
import { Toggle } from "@/components/ui/Toggle";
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
  type PricingIssue,
  type PricingState,
} from "@/lib/admin/pricing";
import { cn } from "@/lib/cn";
import { useFeature } from "@/lib/features/client";
import { formatPercent, LOW_MARKUP_THRESHOLD_PERCENT, MARKUP_PRESETS, TAX_PER_MILLE } from "@/lib/money";
import { costSum, milli } from "@/lib/admin/last-purchase";

export interface PricingFieldsProps {
  /** Unique per card, used for input ids. */
  idPrefix: string;
  state: PricingState;
  onChange: (next: PricingState) => void;
  isPromo: boolean;
  onPromoChange: (isPromo: boolean) => void;
  disabled?: boolean;
  /** Inline validation messages (default true; the manual form shows them after submit). */
  showIssues?: boolean;
  /** No cost is known: only the price can be set, there is no margin to say. */
  priceOnly?: boolean;
  /** Said instead of the sentence about the cost. */
  costNote?: string;
}

const LOW_MARKUP_MESSAGE = `Margen sobre coste por debajo del ${formatPercent(LOW_MARKUP_THRESHOLD_PERCENT)}`;

/** The messages of the issues whose code starts with `prefix`, or undefined when there are none. */
function issueText(issues: readonly PricingIssue[], prefix: "MARKUP" | "PRICE"): string | undefined {
  const own = issues.filter((i) => i.startsWith(prefix));
  return own.length > 0 ? own.map((i) => PRICING_ISSUE_MESSAGES[i]).join(" ") : undefined;
}

/**
 * The pricing decision of one product: the two bi-directionally synced inputs of the spec
 * ("Margen sobre coste" with the 20 % oferta / 35 % normal / 50 % premium presets, and "Precio
 * de venta") side by side where there is room, then the OFERTA switch. Logic lives in
 * src/lib/admin/pricing.ts.
 */
export function PricingFields({ idPrefix, state, onChange, isPromo, onPromoChange, disabled, showIssues = true, priceOnly = false, costNote }: PricingFieldsProps) {
  const offers = useFeature("offers");
  const low = isLowMarkup(state);
  const share = shareWords(state);
  const loss = lossSentence(state);
  const issues = showIssues ? validatePricing(state) : [];
  const { iva, cost } = state;
  const unknown = iva === null && !priceOnly;
  const costs =
    iva === null
      ? "Elige el IVA para ver el precio."
      : cost > 0
        ? `Con IVA ${formatPercent(iva)} y recargo ${formatPercent(TAX_PER_MILLE[iva] / 10 - iva)}, te cuesta ${milli(costSum(cost, iva, null).cost)} €/kg.`
        : `El margen es sobre el coste con IVA ${formatPercent(iva)} y recargo ${formatPercent(TAX_PER_MILLE[iva] / 10 - iva)}.`;

  return (
    <div className="@container flex flex-col gap-4">
      {/* Side by side from 26rem (the preset keys go under both), stacked on phones: markup, presets, price. */}
      <div className="grid grid-cols-1 items-start gap-x-3 gap-y-3 @[26rem]:grid-cols-2">
        {!priceOnly && <TextField
          id={`${idPrefix}-markup`}
          label="Margen sobre coste (%)"
          size="lg"
          numeric
          suffix="%"
          inputMode="decimal"
          enterKeyHint="done"
          disabled={disabled || unknown}
          placeholder={unknown ? "s/d" : undefined}
          value={unknown ? "" : state.markupInput}
          onValueChange={(raw) => onChange(setMarkup(state, raw))}
          onBlur={() => onChange(normalizeMarkupInput(state))}
          error={issueText(issues, "MARKUP")}
        />}
        <TextField
          id={`${idPrefix}-price`}
          label="Precio de venta (€/kg)"
          size="lg"
          numeric
          suffix="€/kg"
          inputMode="decimal"
          enterKeyHint="done"
          disabled={disabled || unknown}
          placeholder={unknown ? "s/d" : undefined}
          value={unknown ? "" : state.priceInput}
          onValueChange={(raw) => onChange(setPrice(state, raw))}
          onBlur={() => onChange(normalizePriceInput(state))}
          error={issueText(issues, "PRICE")}
          className={priceOnly ? undefined : "@max-[26rem]:order-last"}
        />
        {!priceOnly && <div role="group" aria-label="Márgenes rápidos" className={cn(segmentGroupClass({ fullWidth: true }), "@[26rem]:col-span-2")}>
          {MARKUP_PRESETS.map((preset) => {
            const active = !unknown && isPresetActive(state, preset.value);
            return (
              <button
                key={preset.value}
                type="button"
                aria-pressed={active}
                disabled={disabled || unknown}
                onClick={() => onChange(applyPreset(state, preset.value))}
                className={segmentClass({ selected: active, fullWidth: true })}
              >
                <span className="num text-center leading-tight">{preset.label}</span>
              </button>
            );
          })}
        </div>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="num min-w-0 flex-1 basis-64 text-sm text-ink-muted">
          {(loss !== null || low) && <p className="font-semibold text-warn-ink">{loss ?? `${LOW_MARKUP_MESSAGE}.`}</p>}
          <p>
            {costNote ?? costs}
            {costNote === undefined && share !== null && loss === null && cost > 0 && ` Ganas el ${share}.`}
          </p>
        </div>
        {offers && <Toggle label="OFERTA" checked={isPromo} disabled={disabled} onChange={onPromoChange} />}
      </div>
    </div>
  );
}
