"use client";

import { Delete } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface PinPadProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  /** A check is running: presses are ignored, the keys look the same (no blink). */
  busy?: boolean;
  /** Called when the last digit is entered. */
  onComplete?: (pin: string) => void;
  /** A refused PIN, shown where the circles were; the next digit brings them back. */
  message?: ReactNode;
  /** A muted line in the circles' place, e.g. "Comprobando el PIN…". */
  note?: ReactNode;
  /** The lower-left cell, e.g. the "Volver" link (style it with PIN_KEY). */
  corner?: ReactNode;
}

/** One keypad key: 64 to 80 px high, as tall as the screen allows. */
export const PIN_KEY =
  "num inline-flex min-h-[clamp(4rem,9dvh,5rem)] w-full select-none items-center justify-center gap-1.5 rounded-key border border-line bg-surface font-semibold text-ink shadow-key transition-transform duration-75 focus-visible:outline-offset-3 active:scale-[0.98] active:shadow-none";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"] as const;

/**
 * PIN keypad as wide as its column, with one 48 px row above it for the circles or a message of
 * up to two lines, so the keys never move. No native keyboard needed on tablets.
 */
export function PinPad({ value, onChange, length = 4, busy, onComplete, message, note, corner }: PinPadProps) {
  const press = (key: (typeof KEYS)[number]) => {
    if (busy) return;
    if (key === "del") {
      onChange(value.slice(0, -1));
      return;
    }
    if (key === "" || value.length >= length) return;
    const next = value + key;
    onChange(next);
    if (next.length === length) onComplete?.(next);
  };
  const hidden = Boolean(message || note);

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="-my-1 grid h-12 place-items-center">
        {/* A live region announces its text content: the progress is sr-only text. */}
        <div role="status" className={cn("flex gap-4", hidden && "sr-only")}>
          <span className="sr-only">
            PIN: {value.length} de {length} dígitos
          </span>
          {Array.from({ length }, (_, i) => (
            <span key={i} aria-hidden className={cn("size-5.5 rounded-full border-2", i < value.length ? "border-ink bg-ink" : "border-field")} />
          ))}
        </div>
        {message && (
          <p role="alert" className="font-semibold text-balance text-alert-ink">
            {message}
          </p>
        )}
        {!message && note && <p className="text-ink-muted">{note}</p>}
      </div>
      <div className="grid w-full grid-cols-3 gap-2.5">
        {KEYS.map((k, i) =>
          k === "" ? (
            <div key={i} className="grid">
              {corner}
            </div>
          ) : (
            <button key={i} type="button" onClick={() => press(k)} aria-label={k === "del" ? "Borrar" : k} aria-disabled={busy || undefined} className={cn(PIN_KEY, "text-3xl")}>
              {k === "del" ? <Delete className="size-8" aria-hidden /> : k}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
