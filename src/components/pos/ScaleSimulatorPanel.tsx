"use client";

import { RotateCcw, SlidersHorizontal, TriangleAlert, Weight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useScaleSnapshot, useScaleStatus, useSimulatorGrams } from "@/hooks/useSerialScale";
import { cn } from "@/lib/cn";
import { formatKg } from "@/lib/money";
import { COUNTER_SCALE_MAX_GRAMS, SIMULATOR_MAX_GRAMS, type ScaleController } from "@/lib/scale/controller";

const QUICK_WEIGHTS = [
  { grams: 250, label: "0,250 kg", short: "250 g" },
  { grams: 500, label: "0,500 kg", short: "500 g" },
  { grams: 1000, label: "1,000 kg", short: "1 kg" },
  { grams: 2000, label: "2,000 kg", short: "2 kg" },
] as const;

// Phones: one row that scrolls sideways, quick weights first, so the grid keeps its height.
const QUICK_KEY = "num shrink-0 whitespace-nowrap max-sm:min-w-16 max-sm:shrink max-sm:gap-1 max-sm:px-1 max-sm:text-sm low:min-w-16 low:px-3";
const QUICK_ICON = "size-5 max-sm:hidden low:hidden";

/** The quick weights and "Cero": short labels on phones and in low windows. */
function QuickWeightKeys({ controller }: { controller: ScaleController }) {
  return (
    <>
      {QUICK_WEIGHTS.map((q) => (
        <Button key={q.grams} className={QUICK_KEY} icon={<Weight className={QUICK_ICON} aria-hidden />} onClick={() => controller.setSimulatedGrams(q.grams)}>
          <span className="max-sm:hidden low:hidden">{q.label}</span>
          <span className="sm:hidden low:inline">{q.short}</span>
        </Button>
      ))}
      <Button className={QUICK_KEY} icon={<RotateCcw className={QUICK_ICON} aria-hidden />} onClick={() => controller.setSimulatedGrams(0)}>
        Cero
      </Button>
    </>
  );
}

/** A window 480 px high or less has no row for the panel: its keys share the tabs' row. */
export function ShortScreenWeights({ controller }: { controller: ScaleController }) {
  const status = useScaleStatus(controller);
  if (status !== "simulated") return null;
  return (
    <div role="group" aria-label="Simulador de balanza" className="hidden shrink-0 gap-2 low:flex">
      <QuickWeightKeys controller={controller} />
    </div>
  );
}

/**
 * Slider fallback when there is no scale (testing / unsupported browsers). 0–15 kg in 5 g steps, a
 * little further in the public demo to show the overload.
 * Renders nothing unless the simulator is on (Ajustes de la balanza → Usar simulador). In a real
 * shop it is amber and headed by a warning that stays on every screen; in the public demo the
 * demo tag already says the weights are invented, so only the controls show. `controls` is false
 * where nothing is weighed ("Otras tiendas"). Phones keep the quick weights only.
 */
export function ScaleSimulatorPanel({ controller, demo = false, controls = true }: { controller: ScaleController; demo?: boolean; controls?: boolean }) {
  const scale = useScaleSnapshot(controller);
  const chosen = useSimulatorGrams(controller);
  if (scale.status !== "simulated" || (demo && !controls)) return null;
  return (
    // Low, only the real shop's warning stays here: the keys move beside the tabs (ShortScreenWeights).
    <section aria-label="Simulador de balanza" className={cn("border-b", demo ? "border-line bg-surface low:hidden" : "border-warn/40 bg-warn-soft")}>
      {/* A real shop, permanently while simulating: nobody may take these weights for real ones.
          One thin line (two on phones), so the products keep their room. */}
      {!demo && (
        <p role="alert" className="flex items-center gap-2 border-b border-alert/40 bg-alert-soft px-4 py-1 text-sm font-semibold text-alert-ink max-sm:px-2">
          <TriangleAlert className="size-5 shrink-0" aria-hidden />
          {/* Phones drop the second sentence from sight, not from the announcement. */}
          <span>
            SIMULADOR: LOS PESOS SON INVENTADOS. <span className="max-sm:sr-only">No cobres ni apuntes nada real.</span>
          </span>
        </p>
      )}
      {controls && (
      <div className="flex flex-wrap items-center gap-3 px-4 py-1 max-sm:flex-nowrap max-sm:gap-2 max-sm:px-2 max-sm:py-0.5 low:hidden">
        <span className={cn("inline-flex items-center gap-2 font-semibold max-sm:sr-only", demo ? "text-ink-muted" : "text-warn-ink")}>
          <SlidersHorizontal className="size-5" aria-hidden />
          Simulador
        </span>
        <input
          type="range"
          min={0}
          max={demo ? COUNTER_SCALE_MAX_GRAMS : SIMULATOR_MAX_GRAMS}
          step={5}
          value={chosen}
          onChange={(e) => controller.setSimulatedGrams(Number(e.target.value))}
          aria-label="Peso simulado"
          aria-valuetext={formatKg(chosen)}
          // At 1024 px the row is full: the slider gives way, so that text drawn a little wider by another system or
          // tablet does not put the keys on a second line and take 76 px from the ticket.
          className="h-16 min-w-24 flex-1 cursor-pointer accent-primary max-sm:hidden short:hidden"
        />
        <div className="flex flex-wrap gap-2 max-sm:flex-1 max-sm:flex-nowrap max-sm:gap-1.5 max-sm:*:flex-1 short:flex-1 short:flex-nowrap short:*:flex-1">
          <QuickWeightKeys controller={controller} />
        </div>
      </div>
      )}
    </section>
  );
}
