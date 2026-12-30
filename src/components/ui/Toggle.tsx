"use client";

import { cn } from "@/lib/cn";

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** Visually show the label next to the switch (default true). */
  showLabel?: boolean;
  disabled?: boolean;
  /** On, but doing nothing until something else is switched on: drawn without the colour of a working switch. */
  idle?: boolean;
  /** "promo": the OFERTA switch, in the colours of the OFERTA price card. */
  tone?: "primary" | "promo";
  className?: string;
}

/** Track and thumb when on. Off, both tones show a grey thumb on a white, grey-bordered track. */
const ON = {
  primary: { track: "border-primary bg-primary", thumb: "bg-white", label: "text-primary-press" },
  promo: { track: "border-field bg-cartel", thumb: "bg-ink", label: "rounded-tag bg-cartel px-2 py-0.5 text-on-cartel" },
} as const;

const IDLE = { track: "border-field bg-field", thumb: "bg-white", label: "text-ink-muted" } as const;

/** Large switch (whole 64 px row is the hit target). Used for the OFERTA toggle. */
export function Toggle({ checked, onChange, label, showLabel = true, disabled, idle = false, tone = "promo", className }: ToggleProps) {
  const on = idle ? IDLE : ON[tone];
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={showLabel ? undefined : label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "inline-flex min-h-16 select-none items-center gap-3 rounded-key px-3 font-semibold tracking-wide transition-transform duration-75 active:scale-[0.98] disabled:opacity-50",
        className,
      )}
    >
      <span aria-hidden className={cn("relative inline-flex h-9 w-16 shrink-0 items-center rounded-full border transition-colors", checked ? on.track : "border-field bg-surface")}>
        <span className={cn("absolute size-7 rounded-full transition-transform", checked ? cn("translate-x-8", on.thumb) : "translate-x-1 bg-field")} />
      </span>
      {showLabel && <span className={checked ? on.label : "text-ink-muted"}>{label}</span>}
    </button>
  );
}
