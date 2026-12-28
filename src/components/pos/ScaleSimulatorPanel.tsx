"use client";

import { RotateCcw, SlidersHorizontal, Weight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { useScaleSnapshot, useSimulatorGrams } from "@/hooks/useSerialScale";
import { cn } from "@/lib/cn";
import { formatKg } from "@/lib/money";
import { SIMULATOR_MAX_GRAMS, type ScaleController } from "@/lib/scale/controller";

const QUICK_WEIGHTS = [
  { grams: 250, label: "0,250 kg" },
  { grams: 500, label: "0,5 kg" },
  { grams: 1000, label: "1 kg" },
  { grams: 2000, label: "2 kg" },
] as const;

// Phones: one row that scrolls sideways, quick weights first, so the grid keeps its height.
const QUICK_KEY = "num shrink-0 max-sm:min-w-16 max-sm:shrink max-sm:gap-1 max-sm:px-1";
const QUICK_ICON = "size-5 max-sm:hidden";

/**
 * Slider fallback when there is no scale (testing / unsupported browsers). 0–15 kg in 5 g steps.
 * Renders nothing unless the simulator is on (Ajustes de la balanza → Usar simulador). Amber in a
 * real shop, where a simulated weight needs a look; plain in the public demo (a demo note is
 * never amber). Phones keep the quick weights only: nothing scrolls sideways.
 */
export function ScaleSimulatorPanel({ controller, demo = false }: { controller: ScaleController; demo?: boolean }) {
  const scale = useScaleSnapshot(controller);
  const chosen = useSimulatorGrams(controller);
  if (scale.status !== "simulated") return null;
  return (
    <section aria-label="Simulador de balanza" className={cn("border-b", demo ? "border-line bg-surface" : "border-warn/40 bg-warn-soft")}>
      {/* Permanent while simulating: nobody may take these weights for real ones. One line from
          tablets up, so the ticket below keeps its room at 1024x768. */}
      <div className="px-4 pt-2 max-sm:px-2 max-sm:pt-1.5">
        <Notice tone="error" fill title={<span className="max-sm:text-sm">SIMULADOR: LOS PESOS SON INVENTADOS. No cobres ni apuntes nada real.</span>} />
      </div>
      <div className="flex flex-wrap items-center gap-3 px-4 py-2 max-sm:flex-nowrap max-sm:gap-2 max-sm:px-2 max-sm:py-1">
        <span className={cn("inline-flex items-center gap-2 font-semibold max-sm:sr-only", demo ? "text-ink-muted" : "text-warn-ink")}>
          <SlidersHorizontal className="size-5" aria-hidden />
          Simulador
        </span>
        <input
          type="range"
          min={0}
          max={SIMULATOR_MAX_GRAMS}
          step={5}
          value={chosen}
          onChange={(e) => controller.setSimulatedGrams(Number(e.target.value))}
          aria-label="Peso simulado"
          aria-valuetext={formatKg(chosen)}
          className="h-16 min-w-48 flex-1 cursor-pointer accent-primary max-sm:hidden"
        />
        <div className="flex flex-wrap gap-2 max-sm:flex-1 max-sm:flex-nowrap max-sm:gap-1.5 max-sm:*:flex-1">
          {QUICK_WEIGHTS.map((q) => (
            <Button key={q.grams} className={QUICK_KEY} icon={<Weight className={QUICK_ICON} aria-hidden />} onClick={() => controller.setSimulatedGrams(q.grams)}>
              {q.label}
            </Button>
          ))}
          <Button className={QUICK_KEY} icon={<RotateCcw className={QUICK_ICON} aria-hidden />} onClick={() => controller.setSimulatedGrams(0)}>
            Cero
          </Button>
        </div>
      </div>
    </section>
  );
}
