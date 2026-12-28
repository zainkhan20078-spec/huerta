"use client";

import { RotateCcw, SlidersHorizontal, Weight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { useScaleSnapshot } from "@/hooks/useSerialScale";
import { formatKg } from "@/lib/money";
import { SIMULATOR_MAX_GRAMS, type ScaleController } from "@/lib/scale/controller";

const QUICK_WEIGHTS = [
  { grams: 250, label: "0,250 kg" },
  { grams: 500, label: "0,5 kg" },
  { grams: 1000, label: "1 kg" },
  { grams: 2000, label: "2 kg" },
] as const;

/**
 * Slider fallback when there is no scale (testing / unsupported browsers). 0–15 kg in 5 g steps.
 * Renders nothing unless the simulator is on (Ajustes de la balanza → Usar simulador).
 */
export function ScaleSimulatorPanel({ controller }: { controller: ScaleController }) {
  const scale = useScaleSnapshot(controller);
  if (scale.status !== "simulated") return null;
  return (
    <section aria-label="Simulador de balanza" className="flex flex-wrap items-center gap-3 border-b border-warn/40 bg-warn-soft px-4 py-2">
      {/* Permanent while simulating: nobody may take these weights for real ones. */}
      {/* One line: the ticket below keeps its room on a 1024x768 tablet. */}
      <Notice tone="error" title="SIMULADOR: LOS PESOS SON INVENTADOS. No cobres ni apuntes nada real." className="w-full py-2" />
      <span className="inline-flex items-center gap-2 font-semibold text-warn">
        <SlidersHorizontal className="size-5" aria-hidden />
        Simulador
      </span>
      <input
        type="range"
        min={0}
        max={SIMULATOR_MAX_GRAMS}
        step={5}
        value={scale.grams}
        onChange={(e) => controller.setSimulatedGrams(Number(e.target.value))}
        aria-label="Peso simulado"
        aria-valuetext={formatKg(scale.grams)}
        className="h-16 min-w-48 flex-1 cursor-pointer accent-primary"
      />
      <div className="flex flex-wrap gap-2">
        {QUICK_WEIGHTS.map((q) => (
          <Button key={q.grams} className="num" icon={<Weight className="size-5" aria-hidden />} onClick={() => controller.setSimulatedGrams(q.grams)}>
            {q.label}
          </Button>
        ))}
        <Button icon={<RotateCcw className="size-5" aria-hidden />} onClick={() => controller.setSimulatedGrams(0)}>
          Cero
        </Button>
      </div>
    </section>
  );
}
