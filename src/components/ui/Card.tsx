import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const TONES = {
  default: "border-line",
  /** Something on the card must be fixed before continuing (e.g. an invalid price). */
  alert: "border-alert",
} as const;

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  tone?: keyof typeof TONES;
}

/**
 * Static, flat white card with the 1px #E4E4E7 border: nothing on it says "press me".
 * Pick the border with `tone`; `className` is for padding and layout only.
 */
export function Card({ tone = "default", className, ...rest }: CardProps) {
  return <div className={cn("rounded-card border bg-surface", TONES[tone], className)} {...rest} />;
}
