import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { buttonClass, type ButtonVariant } from "./Button";

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> {
  /** Accessible name (becomes aria-label): say what the tap does, e.g. "Quitar Tomate". */
  label: string;
  /** lucide-react icon element with aria-hidden; the button sizes it to 28 px. */
  icon: ReactNode;
  variant?: ButtonVariant;
}

/** Square 64 px icon-only button (close, settings, remove line). */
export function IconButton({ label, icon, variant = "ghost", className, type = "button", ...rest }: IconButtonProps) {
  return (
    <button type={type} aria-label={label} className={cn(buttonClass({ variant, size: "icon" }), className)} {...rest}>
      {icon}
    </button>
  );
}
