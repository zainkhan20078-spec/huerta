import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Badge } from "./Badge";
import { TONE_CLASSES, type Tone } from "./tones";

/** The sync pill's vocabulary (see sale-queue syncPill), mapped onto the shared tones. */
export type StatusTone = "ok" | "warn" | "error" | "neutral";

const TONE: Record<StatusTone, Tone> = { ok: "ok", warn: "warn", error: "alert", neutral: "neutral" };

/**
 * Live status pill for top bars, e.g. "Online • Sincronizado" / "Modo Offline • Pendiente":
 * a Badge that screen readers announce when it changes. Without an icon it shows a dot.
 */
export function StatusPill({ tone, children, icon, className }: { tone: StatusTone; children: ReactNode; icon?: ReactNode; className?: string }) {
  const badgeTone = TONE[tone];
  return (
    <Badge
      role="status"
      aria-live="polite"
      tone={badgeTone}
      className={className}
      icon={icon ?? <span className={cn("size-2.5 rounded-full", TONE_CLASSES[badgeTone].dot)} aria-hidden />}
    >
      {children}
    </Badge>
  );
}
