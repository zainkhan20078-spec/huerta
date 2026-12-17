"use client";

import { cn } from "@/lib/cn";

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** Visually show the label next to the switch (default true). */
  showLabel?: boolean;
  disabled?: boolean;
  tone?: "primary" | "alert";
  className?: string;
}

/** Large switch (whole 64 px row is the hit target). Used for the OFERTA toggle. */
export function Toggle({ checked, onChange, label, showLabel = true, disabled, tone = "alert", className }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={showLabel ? undefined : label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "inline-flex min-h-16 select-none items-center gap-3 rounded-xl px-3 font-semibold tracking-wide transition-transform duration-75 active:scale-[0.98] disabled:opacity-50",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "relative inline-flex h-9 w-16 shrink-0 items-center rounded-full border transition-colors",
          checked ? (tone === "alert" ? "border-alert bg-alert" : "border-primary bg-primary") : "border-line-strong bg-line",
        )}
      >
        <span className={cn("absolute size-7 rounded-full bg-white shadow-sm transition-transform", checked ? "translate-x-8" : "translate-x-1")} />
      </span>
      {showLabel && <span className={cn(checked ? (tone === "alert" ? "text-alert" : "text-primary") : "text-ink-muted")}>{label}</span>}
    </button>
  );
}
