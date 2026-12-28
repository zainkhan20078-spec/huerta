import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface InEnglishProps {
  children: ReactNode;
  /** "span" or "small" inside a button, a heading or a paragraph. */
  as?: "p" | "span" | "small";
  /** Muted grey unless it stands on a dark or coloured key: then it takes that key's colour. */
  inherit?: boolean;
  className?: string;
}

/**
 * The public demo's one English line, beside the Spanish it explains. A shop's build renders
 * nothing: PUBLIC_DEMO is written into the code at build time (next.config.ts), so this works in
 * server and client components alike, without passing a flag down.
 */
export function InEnglish({ children, as: Tag = "p", inherit = false, className }: InEnglishProps) {
  if (process.env.PUBLIC_DEMO !== "1") return null;
  return (
    <Tag lang="en" className={cn("text-sm font-normal", !inherit && "text-ink-muted", className)}>
      {children}
    </Tag>
  );
}
