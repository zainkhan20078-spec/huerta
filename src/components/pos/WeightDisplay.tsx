"use client";

import { Activity, TriangleAlert, Unplug, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { useScaleSnapshot } from "@/hooks/useSerialScale";
import { cn } from "@/lib/cn";
import { formatKg, formatKgNumber } from "@/lib/money";
import type { ScaleController } from "@/lib/scale/controller";
import type { ScaleSnapshot } from "@/lib/scale/types";

type Indicator = "stable" | "unstable" | "overload" | "no-signal";

export function weightIndicator(s: Pick<ScaleSnapshot, "status" | "stable" | "overload" | "stale">): Indicator {
  if ((s.status !== "connected" && s.status !== "simulated") || s.stale) return "no-signal";
  if (s.overload) return "overload";
  return s.stable ? "stable" : "unstable";
}

const LABELS: Record<Indicator, string> = { stable: "Estable", unstable: "Inestable", overload: "Sobrecarga", "no-signal": "Sin señal" };

/** A problem is a tinted badge; a good or idle scale is a quiet dot or icon and the word. */
const ALERTS: Partial<Record<Indicator, { tone: "warn" | "alert"; Icon: LucideIcon }>> = {
  unstable: { tone: "warn", Icon: Activity },
  overload: { tone: "alert", Icon: TriangleAlert },
};

function StateLabel({ indicator }: { indicator: Indicator }) {
  const alert = ALERTS[indicator];
  if (alert) {
    return (
      <Badge tone={alert.tone} size="md" icon={<alert.Icon aria-hidden />} className="max-sm:gap-1 max-sm:py-0 max-sm:text-sm max-sm:[&>svg]:size-4 low:gap-1 low:py-0 low:text-sm low:[&>svg]:size-4">
        {LABELS[indicator]}
      </Badge>
    );
  }
  return (
    <span className={cn("inline-flex items-center gap-2 text-base font-semibold whitespace-nowrap max-sm:gap-1.5 max-sm:text-sm low:gap-1.5 low:text-sm", indicator === "stable" ? "text-primary-press" : "text-ink-muted")}>
      {indicator === "stable" ? <span className="size-2.5 rounded-full bg-primary" aria-hidden /> : <Unplug className="size-5 max-sm:size-4" aria-hidden />}
      {LABELS[indicator]}
    </span>
  );
}

/**
 * Huge live weight readout ("1,230 kg") with its state. tabular-nums so digits never jitter.
 * Low screens put the state under the figures, so no word is ever cut; a phone gives the two a line of
 * their own. The only part of the top bar that re-renders on every scale reading.
 */
export function WeightDisplay({ controller, className }: { controller: ScaleController; className?: string }) {
  const scale = useScaleSnapshot(controller);
  const indicator = weightIndicator(scale);
  const dim = indicator === "no-signal";
  const bad = indicator === "overload" || scale.grams < 0;
  return (
    <div className={cn("flex min-w-0 items-center gap-4 max-sm:items-baseline max-sm:gap-3 low:flex-col low:items-start low:gap-0", className)} aria-label={`Peso: ${formatKg(scale.grams)}, ${LABELS[indicator]}`} role="group">
      <output aria-live="off" className={cn("num cartel text-readout whitespace-nowrap max-sm:text-4xl max-sm:leading-none lg:text-readout-lg low:text-4xl low:leading-none", dim ? "text-ink-faint" : bad ? "text-alert-ink" : "text-ink")}>
        {formatKgNumber(scale.grams)} <span className="text-3xl max-sm:text-2xl low:text-2xl">kg</span>
      </output>
      <StateLabel indicator={indicator} />
    </div>
  );
}
