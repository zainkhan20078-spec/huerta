import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { toneClass, type Tone } from "./tones";

export type BadgeSize = "sm" | "md";

/** Icons are sized by the badge, so callers pass `<Clock aria-hidden />` without a size. */
const SIZES: Record<BadgeSize, string> = {
  sm: "gap-1.5 px-2.5 py-1 text-sm [&>svg]:size-4",
  md: "gap-2 px-3 py-1.5 text-base [&>svg]:size-5",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone: Tone;
  size?: BadgeSize;
  /** lucide-react icon element (aria-hidden) shown before the text. */
  icon?: ReactNode;
  children: ReactNode;
}

/**
 * Small rounded status label: "Pendiente", "6 sin asignar", "Ya escaneada".
 * Always rounded-full and tabular figures. The badge never changes letter case:
 * write the text in sentence case, except verbatim spec labels such as OFERTA.
 */
export function Badge({ tone, size = "sm", icon, children, className, ...rest }: BadgeProps) {
  return (
    <span className={cn("num inline-flex shrink-0 items-center rounded-full border font-semibold leading-tight [&>svg]:shrink-0", SIZES[size], toneClass(tone), className)} {...rest}>
      {icon}
      {children}
    </span>
  );
}

/** The spec's OFERTA badge (is_promo), identical on the till, the stock hub and the review screen. */
export function PromoBadge({ size = "sm" }: { size?: BadgeSize }) {
  return (
    <Badge tone="promo" size={size} className="tracking-wide">
      OFERTA
    </Badge>
  );
}
