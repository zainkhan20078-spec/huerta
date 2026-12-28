import { AlertTriangle, CheckCircle2, Info, XCircle, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { toneClass, type Tone } from "./tones";

/** What the message is about; the colours come from the shared tones. */
export type NoticeTone = "info" | "success" | "warn" | "error";

const STYLES: Record<NoticeTone, { tone: Tone; Icon: LucideIcon }> = {
  info: { tone: "neutral", Icon: Info },
  success: { tone: "ok", Icon: CheckCircle2 },
  warn: { tone: "warn", Icon: AlertTriangle },
  error: { tone: "alert", Icon: XCircle },
};

/**
 * Inline message block (errors, confirmations). Errors are announced at once
 * (role="alert"), everything else politely (role="status"). The `action` sits beside
 * the text and wraps under it when there is no room for both (phones).
 * `fill` stretches it over its parent with the content centred (the till's tap notices).
 */
export function Notice({ tone, title, children, action, fill }: { tone: NoticeTone; title?: ReactNode; children?: ReactNode; action?: ReactNode; fill?: boolean }) {
  const { tone: colours, Icon } = STYLES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn("flex flex-wrap gap-3 rounded-card border", fill ? "h-full content-center items-center px-4 py-1" : "items-start p-4", toneClass(colours))}
    >
      <Icon className={cn("size-6 shrink-0", !fill && "mt-0.5")} aria-hidden />
      <div className="min-w-0 grow basis-48">
        {title && <p className="font-bold">{title}</p>}
        {children && <div className="text-base">{children}</div>}
      </div>
      {action}
    </div>
  );
}
