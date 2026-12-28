import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "size"> {
  id: string;
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  /** Unit shown after the value, e.g. "€/kg". */
  suffix?: string;
  /** Shown before the value inside the field, e.g. a lucide icon (aria-hidden). */
  leading?: ReactNode;
  error?: string;
  hint?: string;
  /** Adds tabular figures for numeric fields. */
  numeric?: boolean;
  /** lg: the big price/markup inputs of the review screen. */
  size?: "md" | "lg";
  /** Classes for the input itself (`className` is the whole field). */
  inputClassName?: string;
}

const SIZES = {
  md: { value: "text-xl font-semibold", suffix: "text-lg font-semibold" },
  lg: { value: "text-2xl font-bold", suffix: "text-xl font-semibold" },
} as const;

/** 64 px text input with label, optional leading slot, unit suffix and inline error or hint. */
export function TextField({ id, label, value, onValueChange, suffix, leading, error, hint, numeric, size = "md", className, inputClassName, ...rest }: TextFieldProps) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  const type = SIZES[size];
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-semibold text-ink-muted">
        {label}
      </label>
      <div
        className={cn(
          "flex min-h-16 items-center gap-2 rounded-key border bg-surface px-4 focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-primary",
          error ? "border-alert" : "border-field",
        )}
      >
        {leading && <span className="flex shrink-0 items-center text-ink-muted">{leading}</span>}
        <input
          id={id}
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          // As tall as the box, so a tap anywhere in it types.
          className={cn("-my-px w-full min-w-0 self-stretch bg-transparent text-ink outline-none focus-visible:outline-none!", type.value, numeric && "num", inputClassName)}
          {...rest}
        />
        {suffix && <span className={cn("shrink-0 text-ink-muted", type.suffix)}>{suffix}</span>}
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-sm font-semibold text-alert-ink">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="num text-sm text-ink-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}
