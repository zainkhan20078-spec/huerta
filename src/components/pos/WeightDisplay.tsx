"use client";

import { Activity, CircleCheck, TriangleAlert, Unplug, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { Tone } from "@/components/ui/tones";
import { useScaleSnapshot } from "@/hooks/useSerialScale";
import { cn } from "@/lib/cn";
import { formatKg } from "@/lib/money";
import type { ScaleController } from "@/lib/scale/controller";
import type { ScaleSnapshot } from "@/lib/scale/types";

type Indicator = "stable" | "unstable" | "overload" | "no-signal";

export function weightIndicator(s: Pick<ScaleSnapshot, "status" | "stable" | "overload" | "stale">): Indicator {
  if ((s.status !== "connected" && s.status !== "simulated") || s.stale) return "no-signal";
  if (s.overload) return "overload";
  return s.stable ? "stable" : "unstable";
}

const INDICATORS: Record<Indicator, { label: string; tone: Tone; Icon: LucideIcon }> = {
  stable: { label: "Estable", tone: "ok", Icon: CircleCheck },
  unstable: { label: "Inestable", tone: "warn", Icon: Activity },
  overload: { label: "Sobrecarga", tone: "alert", Icon: TriangleAlert },
  "no-signal": { label: "Sin señal", tone: "neutral", Icon: Unplug },
};

/**
 * Huge live weight readout ("1,230 kg") with a stability badge. tabular-nums so digits never jitter.
 * The only part of the top bar that re-renders on every scale reading.
 */
export function WeightDisplay({ controller, className }: { controller: ScaleController; className?: string }) {
  const scale = useScaleSnapshot(controller);
  const indicator = weightIndicator(scale);
  const { label, tone, Icon } = INDICATORS[indicator];
  const dim = indicator === "no-signal";
  const bad = indicator === "overload" || scale.grams < 0;
  return (
    <div className={cn("flex min-w-0 items-center gap-4", className)} aria-label={`Peso: ${formatKg(scale.grams)}, ${label}`} role="group">
      <output
        aria-live="off"
        className={cn("num whitespace-nowrap text-readout font-bold tracking-tight lg:text-readout-lg", dim ? "text-ink-faint" : bad ? "text-alert" : "text-ink")}
      >
        {formatKg(scale.grams)}
      </output>
      <Badge tone={tone} size="md" icon={<Icon aria-hidden />}>
        {label}
      </Badge>
    </div>
  );
}
