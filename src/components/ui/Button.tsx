import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "md" | "lg" | "xl";

/*
 * One green primary per view (the next step), white secondary, red danger only inside the
 * confirming step, and quiet (ghost) text for "Vaciar". Keys that act have a lower edge that
 * goes away while pressed. A disabled key is flat grey (a faded colour looked like a rendering
 * fault); a key that is only busy keeps its colour.
 */
const DISABLED_KEY = "disabled:not-aria-busy:border-line disabled:not-aria-busy:bg-line disabled:not-aria-busy:text-ink-muted disabled:shadow-none";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: cn("border border-primary bg-primary text-on-primary shadow-key-primary active:bg-primary-press active:shadow-none", DISABLED_KEY),
  secondary: cn("border border-line bg-surface text-ink shadow-key active:bg-canvas active:shadow-none", DISABLED_KEY),
  danger: cn("border border-alert bg-alert text-white shadow-key-danger active:bg-alert-press active:shadow-none", DISABLED_KEY),
  ghost: "border border-transparent bg-transparent text-ink active:bg-line disabled:not-aria-busy:text-ink-faint",
};

/** Every size satisfies the 64 px minimum touch target, and a worded key is at least 96 px wide. "icon" is the square IconButton. */
const SIZES: Record<ButtonSize | "icon", string> = {
  md: "min-h-16 min-w-24 px-5 text-base gap-2",
  lg: "min-h-16 min-w-24 px-6 text-lg gap-3",
  xl: "min-h-20 min-w-24 px-8 text-xl gap-3",
  icon: "size-16 shrink-0 [&>svg]:size-7",
};

/**
 * The one button look, shared by Button, ButtonLink (a next/link) and IconButton:
 * instant press feedback (active:scale-[0.98]) and no hover-dependent states.
 */
export function buttonClass({ variant, size, fullWidth }: { variant: ButtonVariant; size: ButtonSize | "icon"; fullWidth?: boolean }): string {
  return cn(
    "inline-flex select-none items-center justify-center rounded-key font-semibold transition-transform duration-75 active:scale-[0.98] [&>svg]:shrink-0",
    "disabled:cursor-not-allowed disabled:active:scale-100",
    VARIANTS[variant],
    SIZES[size],
    fullWidth && "w-full",
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** lucide-react icon element, rendered before the label. */
  icon?: ReactNode;
  fullWidth?: boolean;
  /** Shows a spinner instead of the icon and disables the button. */
  loading?: boolean;
}

/** Touch-first button, ≥64 px tall. `className` is for layout only (see cn). */
export function Button({ variant = "secondary", size = "md", icon, fullWidth, loading, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonClass({ variant, size, fullWidth }), className)}
      {...rest}
    >
      {loading ? <span className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" aria-hidden /> : icon}
      {children}
    </button>
  );
}
