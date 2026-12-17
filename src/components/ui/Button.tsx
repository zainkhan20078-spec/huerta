import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "md" | "lg" | "xl";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary border border-primary active:bg-primary-press",
  secondary: "bg-surface text-ink border border-line active:bg-canvas",
  danger: "bg-alert text-white border border-alert active:bg-alert-press",
  ghost: "bg-transparent text-ink border border-transparent active:bg-line",
};

/** Every size satisfies the 64 px minimum touch target. "icon" is the square IconButton. */
const SIZES: Record<ButtonSize | "icon", string> = {
  md: "min-h-16 px-5 text-base gap-2",
  lg: "min-h-16 px-6 text-lg gap-3",
  xl: "min-h-20 px-8 text-xl gap-3",
  icon: "size-16 shrink-0 [&>svg]:size-7",
};

/**
 * The one button look, shared by Button, ButtonLink (a next/link) and IconButton:
 * instant press feedback (active:scale-[0.98]) and no hover-dependent states.
 */
export function buttonClass({ variant, size, fullWidth }: { variant: ButtonVariant; size: ButtonSize | "icon"; fullWidth?: boolean }): string {
  return cn(
    "inline-flex select-none items-center justify-center rounded-xl font-semibold transition-transform duration-75 active:scale-[0.98]",
    "disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100",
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
      {loading ? <span className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden /> : icon}
      {children}
    </button>
  );
}
