"use client";

import { AlertTriangle } from "lucide-react";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { TextField } from "@/components/ui/TextField";
import { Toggle } from "@/components/ui/Toggle";
import {
  applyPreset,
  isLowMarkup,
  isPresetActive,
  normalizeMarkupInput,
  normalizePriceInput,
  pricingGrossMargin,
  PRICING_ISSUE_MESSAGES,
  setMarkup,
  setPrice,
  validatePricing,
  type PricingIssue,
  type PricingState,
} from "@/lib/admin/pricing";
import { useFeature } from "@/lib/features/client";
import { COST_SURCHARGE_PERCENT, formatPercent, LOW_MARKUP_THRESHOLD_PERCENT, MARKUP_PRESETS } from "@/lib/money";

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
}

const LOW_MARKUP_MESSAGE = `Markup por debajo del ${formatPercent(LOW_MARKUP_THRESHOLD_PERCENT)}`;

/** The messages of the issues whose code starts with `prefix`, or undefined when there are none. */
function issueText(issues: readonly PricingIssue[], prefix: "MARKUP" | "PRICE"): string | undefined {
  const own = issues.filter((i) => i.startsWith(prefix));
  return own.length > 0 ? own.map((i) => PRICING_ISSUE_MESSAGES[i]).join(" ") : undefined;
}

/**
 * The pricing decision of one product: the two bi-directionally synced inputs of the spec,
 * "Markup %" (with the 20% Promo / 35% Standard / 50% Premium presets) and "Final Retail
 * Price (€/kg)", then the OFERTA switch. Logic lives in src/lib/admin/pricing.ts.
 */
export function PricingFields({ idPrefix, state, onChange, isPromo, onPromoChange, disabled, showIssues = true }: PricingFieldsProps) {
  const offers = useFeature("offers");
  const low = isLowMarkup(state);
  const margin = pricingGrossMargin(state);
  const issues = showIssues ? validatePricing(state) : [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <TextField
          id={`${idPrefix}-markup`}
          label="Markup %"
          size="lg"
          numeric
          suffix="%"
          inputMode="decimal"
          enterKeyHint="done"
          disabled={disabled}
          value={state.markupInput}
          onValueChange={(raw) => onChange(setMarkup(state, raw))}
          onBlur={() => onChange(normalizeMarkupInput(state))}
          leading={low ? <AlertTriangle className="size-6 text-alert" aria-hidden /> : undefined}
          error={issueText(issues, "MARKUP") ?? (low ? LOW_MARKUP_MESSAGE : undefined)}
        />
        <div role="group" aria-label="Markup rápido" className={segmentGroupClass({ fullWidth: true })}>
          {MARKUP_PRESETS.map((preset) => {
            const active = isPresetActive(state, preset.value);
            return (
              <button
                key={preset.value}
                type="button"
                aria-pressed={active}
                disabled={disabled}
                onClick={() => onChange(applyPreset(state, preset.value))}
                className={segmentClass({ selected: active, fullWidth: true })}
              >
                <span className="num text-center leading-tight">{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <TextField
        id={`${idPrefix}-price`}
        label="Final Retail Price (€/kg)"
        size="lg"
        numeric
        suffix="€/kg"
        inputMode="decimal"
        enterKeyHint="done"
        disabled={disabled}
        value={state.priceInput}
        onValueChange={(raw) => onChange(setPrice(state, raw))}
        onBlur={() => onChange(normalizePriceInput(state))}
        error={issueText(issues, "PRICE")}
      />

      <div className="text-sm text-ink-muted">
        <p>
          Margen bruto sobre venta: <span className="num font-bold text-ink">{margin === null ? "—" : formatPercent(margin)}</span>
        </p>
        <p>
          Markup y margen incluyen IVA + recargo de equivalencia (<span className="num">{formatPercent(COST_SURCHARGE_PERCENT)}</span>) sobre el coste
          proveedor.
        </p>
      </div>

      {offers && <Toggle label="OFERTA" checked={isPromo} disabled={disabled} onChange={onPromoChange} className="self-start" />}
    </div>
  );
}
