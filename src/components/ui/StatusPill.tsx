import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Badge } from "./Badge";
import { TONE_CLASSES, type Tone } from "./tones";

/** The sync pill's vocabulary (see sale-queue syncPill), mapped onto the shared tones. */
export type StatusTone = "ok" | "warn" | "error" | "neutral";

const TONE: Record<StatusTone, Tone> = { ok: "ok", warn: "warn", error: "alert", neutral: "neutral" };

/** All well: muted words, no dot and no box, so the normal state stays quiet (colour means state). */
function QuietStatus({ children, className, icon }: { children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <span role="status" aria-live="polite" className={cn("num inline-flex items-center gap-2 text-sm font-semibold text-ink-muted [&>svg]:size-4 [&>svg]:shrink-0", className)}>
      {icon}
      {children}
    </span>
  );
}

/**
 * Live status for top bars, e.g. "En línea y al día" / "Sin conexión: 1 venta por enviar":
 * screen readers announce it when it changes. "ok" is quiet text; anything that needs attention
 * is a tinted pill, with a dot when it has no icon.
 */
export function StatusPill({ tone, children, icon, className }: { tone: StatusTone; children: ReactNode; icon?: ReactNode; className?: string }) {
  if (tone === "ok") {
    return (
      <QuietStatus className={className} icon={icon}>
        {children}
      </QuietStatus>
    );
  }
  const badgeTone = TONE[tone];
  return (
    <Badge
      role="status"
      aria-live="polite"
      tone={badgeTone}
      shape="pill"
      className={className}
      icon={icon ?? <span className={cn("size-2.5 rounded-full", TONE_CLASSES[badgeTone].dot)} aria-hidden />}
    >
      {children}
    </Badge>
  );
}
