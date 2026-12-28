"use client";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { cn } from "@/lib/cn";
import { IVA_RATES, type IvaRate } from "@/lib/contracts";
import { formatPercent } from "@/lib/money";

const OPTIONS = IVA_RATES.map((rate) => ({ value: rate as number, label: <span className="num">{formatPercent(rate)}</span> }));

/**
 * The three rates. Every tap answers, also on the one selected; with `selected` null none is.
 * No screen says which rate is right for a product.
 */
export function RateChooser({ label, selected, onChoose, className }: { label: string; selected: IvaRate | null; onChoose: (rate: IvaRate) => void; className?: string }) {
  return (
    <SegmentedControl<number>
      label={label}
      options={OPTIONS}
      value={selected ?? 0}
      onChange={(rate) => onChoose(rate as IvaRate)}
      fullWidth
      className={cn("max-w-80", className)}
    />
  );
}
