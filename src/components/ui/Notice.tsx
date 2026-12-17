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
 */
export function Notice({ tone, title, children, action, className }: { tone: NoticeTone; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  const { tone: colours, Icon } = STYLES[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn("flex flex-wrap items-start gap-3 rounded-2xl border p-4", toneClass(colours), className)}>
      <Icon className="mt-0.5 size-6 shrink-0" aria-hidden />
      <div className="min-w-0 grow basis-48">
        {title && <p className="font-bold">{title}</p>}
        {children && <div className="text-base">{children}</div>}
      </div>
      {action}
    </div>
  );
}
