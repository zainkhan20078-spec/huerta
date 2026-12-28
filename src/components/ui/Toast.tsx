import { CircleCheck, CloudOff } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Where the toast sits, on the page's left edge and never over a figure:
 * - "bottom": the till's "Otras tiendas", whose live weight readout is at the top.
 * - "owner": owner screens, just above the fixed Publicar bar (PublishBar), so the scan buttons
 *   and the tabs, the next things tapped, stay clear.
 * - "ticket-header": the till's "Venta" screen. From lg over the ticket's header, so no product
 *   tile is under it (render it inside a positioned box around that header, TicketPanel `toast`);
 *   below lg above the bottom ticket panel.
 */
export type ToastPlacement = "owner" | "bottom" | "ticket-header";

const PLACEMENT_CLASS: Record<ToastPlacement, string> = {
  owner: "bottom-[calc(7rem+env(safe-area-inset-bottom))] px-4 lg:px-6",
  bottom: "bottom-4 px-4 lg:px-6",
  "ticket-header":
    // Over the ticket's header beside the grid; else above the ticket's bar, or its panel.
    "bottom-4 px-4 roomy:max-lg:bottom-[calc(var(--ticket-max-h)+1rem)] max-sm:bottom-48 short:sm:bottom-24 roomy:lg:absolute roomy:lg:inset-0 roomy:lg:items-center roomy:lg:px-2",
};

/** Shown for four seconds; the caller owns the timing (`useTransient<string>(TOAST_MS)`). */
export const TOAST_MS = 4_000;

/** A plain line says something is done; `offline` says what the network stands in the way of. */
export type ToastLine = string | { offline: string };

/**
 * Short success line on ink, e.g. "Merma registrada: 0,250 kg de Fresa.": one line where it
 * fits, at most 560 px, a tap dismisses it. Purely presentational: the caller owns the timing.
 * The live region is always mounted so screen readers announce each new text.
 * `className` is for layout only, e.g. keeping the banner clear of a side column.
 */
export function Toast({ text, onDismiss, placement, className }: { text: ToastLine | null; onDismiss: () => void; placement: ToastPlacement; className?: string }) {
  const offline = text !== null && typeof text !== "string";
  const Icon = offline ? CloudOff : CircleCheck;
  const line = offline ? text.offline : text;
  return (
    <div aria-live="polite" role="status" className={cn("pointer-events-none fixed inset-x-0 z-50 flex justify-start", PLACEMENT_CLASS[placement], className)}>
      {line !== null && (
        <button
          type="button"
          onClick={onDismiss}
          className="pointer-events-auto flex min-h-16 max-w-[35rem] items-center gap-3 rounded-key bg-ink px-5 py-2 text-left text-base text-white shadow-toast focus-visible:-outline-offset-4 focus-visible:outline-white active:scale-[0.98]"
        >
          <Icon className="size-6 shrink-0" aria-hidden />
          <span className="num">{line}</span>
        </button>
      )}
    </div>
  );
}
