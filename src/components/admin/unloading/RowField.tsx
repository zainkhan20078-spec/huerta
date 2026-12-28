"use client";

import type { ReactNode } from "react";
import { keepTogether } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";

/** One row of the drafts: its label is inside the box on a phone, and in the sticky header from md up. */
export function RowField({
  id,
  label,
  value,
  onValueChange,
  onBlur,
  error,
  note,
  unknown = false,
  className,
}: {
  id: string;
  label: ReactNode;
  value: string;
  onValueChange: (value: string) => void;
  onBlur: () => void;
  /** The value cannot be used. */
  error?: string;
  /** It can, but it needs a look. */
  note?: string;
  /** Nothing can be typed yet: the field says "s/d" (no rate, so no price). */
  unknown?: boolean;
  className?: string;
}) {
  const message = error ?? note;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label
        className={cn(
          "flex min-h-16 flex-col justify-center rounded-key border bg-surface px-3 focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-primary",
          error ? "border-alert" : "border-field",
        )}
      >
        <span className="text-sm leading-5 text-ink-muted md:sr-only">{label}</span>
        <input
          id={id}
          value={unknown ? "" : value}
          placeholder={unknown ? "s/d" : undefined}
          disabled={unknown}
          onChange={(e) => onValueChange(e.target.value)}
          onBlur={onBlur}
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={message ? `${id}-message` : undefined}
          className="num w-full min-w-0 bg-transparent text-2xl leading-8 font-bold outline-none md:text-right"
        />
      </label>
      {message && (
        <p id={`${id}-message`} className={cn("text-sm leading-4.5 md:text-right", error ? "font-semibold text-alert-ink" : "text-warn-ink")}>
          {keepTogether(message)}
        </p>
      )}
    </div>
  );
}
