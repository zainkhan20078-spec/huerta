import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./Button";

export interface ButtonLinkProps extends ComponentProps<typeof Link> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** lucide-react icon element, rendered before the label. */
  icon?: ReactNode;
  fullWidth?: boolean;
}

/** A navigation link that looks exactly like a Button (same variants and sizes). */
export function ButtonLink({ variant = "secondary", size = "md", icon, fullWidth, className, children, ...rest }: ButtonLinkProps) {
  return (
    <Link className={cn(buttonClass({ variant, size, fullWidth }), className)} {...rest}>
      {icon}
      {children}
    </Link>
  );
}
