"use client";

import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { pluralWord, type CountWords } from "@/lib/money";

export interface NumberStepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  /** Unit after the number: a fixed text ("kg") or a noun that agrees with it (CRATE_WORDS: "1 caja", "2 cajas"). */
  unit?: string | CountWords;
  size?: "md" | "lg";
  disabled?: boolean;
  className?: string;
}

/** The unit for the number on screen. */
function unitText(unit: string | CountWords, shown: number): string {
  return typeof unit === "string" ? unit : pluralWord(shown, unit);
}

/**
 * Integer stepper with big − / + buttons and a directly editable center field.
 * Replaces tiny number spinners and dropdowns on touch screens.
 */
/** − and +. Their focus ring is drawn inside: the group clips anything outside them. */
const STEP_KEY = "inline-flex items-center justify-center bg-canvas text-ink focus-visible:-outline-offset-4 active:scale-[0.98] active:bg-line disabled:opacity-40";

export function NumberStepper({ value, onChange, min = 0, max = Number.MAX_SAFE_INTEGER, step = 1, label, unit, size = "md", disabled, className }: NumberStepperProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const big = size === "lg";
  /** What the field shows: the digits being typed, else the value. */
  const shown = draft ?? String(value);

  const commit = (raw: string) => {
    const n = Number.parseInt(raw, 10);
    onChange(Number.isFinite(n) ? clamp(n) : value);
    setDraft(null);
  };

  return (
    <div role="group" aria-label={label} className={cn("inline-flex items-stretch overflow-hidden rounded-key border border-field bg-surface shadow-key", className)}>
      <button
        type="button"
        aria-label={`Restar ${step}`}
        disabled={disabled || value <= min}
        onClick={() => onChange(clamp(value - step))}
        className={cn(STEP_KEY, big ? "min-h-20 w-20" : "min-h-16 w-16")}
      >
        <Minus className={big ? "size-8" : "size-6"} aria-hidden />
      </button>
      <label className="flex min-w-24 flex-1 items-center justify-center gap-2 border-x border-line px-2">
        <span className="sr-only">{label}</span>
        <input
          inputMode="numeric"
          pattern="[0-9]*"
          disabled={disabled}
          value={shown}
          onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ""))}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit(e.currentTarget.value);
          }}
          className={cn("num w-full min-w-0 bg-transparent text-center font-bold", big ? "text-4xl" : "text-2xl")}
        />
        {unit && (
          // Both forms also sit invisibly in the same grid cell, so the stepper keeps one width while
          // the word changes ("1 caja" → "2 cajas") and the buttons never move under the finger.
          <span className="grid shrink-0 text-ink-muted">
            <span className="col-start-1 row-start-1">{unitText(unit, Number(shown))}</span>
            {typeof unit !== "string" && (
              <>
                <span aria-hidden className="invisible col-start-1 row-start-1">{unit.one}</span>
                <span aria-hidden className="invisible col-start-1 row-start-1">{unit.other}</span>
              </>
            )}
          </span>
        )}
      </label>
      <button
        type="button"
        aria-label={`Sumar ${step}`}
        disabled={disabled || value >= max}
        onClick={() => onChange(clamp(value + step))}
        className={cn(STEP_KEY, big ? "min-h-20 w-20" : "min-h-16 w-16")}
      >
        <Plus className={big ? "size-8" : "size-6"} aria-hidden />
      </button>
    </div>
  );
}
