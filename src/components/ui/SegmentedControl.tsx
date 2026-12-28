"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface SegmentOption<T extends string | number> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  /** Small count / status rendered at the end of the segment (e.g. number of items). */
  badge?: ReactNode;
  disabled?: boolean;
  /** "danger": red while selected (the till's "Merma" mode). */
  tone?: SegmentTone;
}

export type SegmentTone = "ink" | "danger";

export interface SegmentedControlProps<T extends string | number> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Accessible name for the group. */
  label: string;
  size?: "md" | "lg";
  fullWidth?: boolean;
  className?: string;
}

/**
 * A chooser is flat and joined: one white box with a line between its parts, the selected part
 * ink. Also for segment-styled links or toggle buttons (AdminNav, markup presets).
 */
export function segmentGroupClass({ fullWidth }: { fullWidth?: boolean }): string {
  return cn("items-stretch divide-x divide-line rounded-key border border-line bg-surface", fullWidth ? "flex w-full" : "inline-flex");
}

/** One part, ≥64 px tall. The focus ring is drawn inside it, so no neighbour or scroll box cuts it. */
export function segmentClass({ selected, size = "md", fullWidth, tone = "ink" }: { selected: boolean; size?: "md" | "lg"; fullWidth?: boolean; tone?: SegmentTone }): string {
  return cn(
    "inline-flex min-h-16 min-w-16 select-none items-center justify-center gap-2 px-4 font-semibold transition-transform duration-75 first:rounded-l-[9px] last:rounded-r-[9px] focus-visible:-outline-offset-4 active:scale-[0.98] disabled:opacity-40 [&>svg]:shrink-0",
    size === "lg" ? "text-lg" : "text-base",
    fullWidth && "flex-1",
    selected ? (tone === "danger" ? "bg-alert text-white focus-visible:outline-white" : "bg-ink text-white") : "bg-surface text-ink active:bg-canvas",
  );
}

/** Index of the option the arrow key moves to, skipping disabled ones; null when none is enabled. */
function nextIndex<T extends string | number>(options: ReadonlyArray<SegmentOption<T>>, value: T, step: 1 | -1): number | null {
  const enabled = options.flatMap((o, i) => (o.disabled ? [] : [i]));
  if (enabled.length === 0) return null;
  const at = enabled.indexOf(options.findIndex((o) => o.value === value));
  if (at === -1) return step === 1 ? enabled[0] : enabled[enabled.length - 1];
  return enabled[(at + step + enabled.length) % enabled.length];
}

const STEPS: Partial<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * Large segmented control. Replaces dropdowns/selects everywhere (touch screens):
 * all options visible, one tap to choose, ≥64 px tall. Keyboard: one Tab stop
 * (the selected option), arrow keys move and select (ARIA radio group pattern).
 */
export function SegmentedControl<T extends string | number>({ options, value, onChange, label, size = "md", fullWidth, className }: SegmentedControlProps<T>) {
  const hasSelection = options.some((o) => o.value === value && !o.disabled);
  const firstEnabled = options.findIndex((o) => !o.disabled);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[e.key];
    if (!step) return;
    const index = nextIndex(options, value, step);
    if (index === null) return;
    e.preventDefault();
    onChange(options[index].value);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cn(segmentGroupClass({ fullWidth }), className)}>
      {options.map((opt, i) => {
        const selected = opt.value === value;
        const tabbable = hasSelection ? selected : i === firstEnabled;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={tabbable ? 0 : -1}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={segmentClass({ selected, size, fullWidth, tone: opt.tone })}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge !== undefined && opt.badge !== null && (
              <span className={cn("num rounded-full px-2 py-0.5 text-sm", selected ? "bg-white text-ink" : "bg-line text-ink")}>{opt.badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
