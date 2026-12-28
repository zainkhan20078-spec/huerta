"use client";

import { Delete } from "lucide-react";
import { cn } from "@/lib/cn";

export interface PinPadProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  /** Called when the last digit is entered. */
  onComplete?: (pin: string) => void;
  error?: boolean;
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"] as const;

/** 4-digit PIN keypad with 80 px keys, as wide as its column. No native keyboard needed on tablets. */
export function PinPad({ value, onChange, length = 4, disabled, onComplete, error }: PinPadProps) {
  const press = (key: (typeof KEYS)[number]) => {
    if (disabled) return;
    if (key === "del") {
      onChange(value.slice(0, -1));
      return;
    }
    if (key === "" || value.length >= length) return;
    const next = value + key;
    onChange(next);
    if (next.length === length) onComplete?.(next);
  };

  return (
    <div className="flex w-full flex-col items-center gap-8">
      {/* A live region announces its text content, not its aria-label: the progress is sr-only text. */}
      <div className="flex gap-4" role="status">
        <span className="sr-only">
          PIN: {value.length} de {length} dígitos
        </span>
        {Array.from({ length }, (_, i) => (
          <span
            key={i}
            className={cn("size-6 rounded-full border-2", i < value.length ? (error ? "border-alert bg-alert" : "border-ink bg-ink") : error ? "border-alert" : "border-field")}
            aria-hidden
          />
        ))}
      </div>
      <div className="grid w-full grid-cols-3 gap-3">
        {KEYS.map((k, i) =>
          k === "" ? (
            <span key={i} aria-hidden />
          ) : (
            <button
              key={i}
              type="button"
              disabled={disabled}
              onClick={() => press(k)}
              aria-label={k === "del" ? "Borrar" : k}
              className="num inline-flex h-20 w-full select-none items-center justify-center rounded-key border border-line bg-surface text-3xl font-semibold text-ink shadow-key active:scale-[0.98] active:bg-line active:shadow-none disabled:opacity-50"
            >
              {k === "del" ? <Delete className="size-8" aria-hidden /> : k}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
