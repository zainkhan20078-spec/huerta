import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Where the toast sits, so it never covers what the screen is for:
 * - "bottom": the till, whose live weight readout is at the top.
 * - "owner": owner screens, just above the fixed Publicar bar (PublishBar), so the scan buttons
 *   and the tabs, the next things tapped, stay clear.
 * - "ticket-header": the till's "Venta" screen from lg, over the ticket's header so no product
 *   tile is under it. Render it inside a positioned box around that header (TicketPanel `toast`);
 *   below lg it sits above the bottom ticket panel.
 */
export type ToastPlacement = "owner" | "bottom" | "ticket-header";

const PLACEMENT_CLASS: Record<ToastPlacement, string> = {
  owner: "bottom-[calc(7rem+env(safe-area-inset-bottom))]",
  bottom: "bottom-4",
  "ticket-header": "bottom-4 max-lg:bottom-[calc(var(--ticket-max-h)+1rem)] max-sm:bottom-48 lg:absolute lg:inset-0 lg:items-center lg:px-2",
};

/**
 * Short success banner, centred across the screen (e.g. "15 cajas en Tienda 2").
 * Purely presentational: the caller owns the timing, normally
 * `const [toast, showToast, clearToast] = useTransient<string>(3_500)`.
 * The live region is always mounted so screen readers announce each new text.
 * `className` is for layout only, e.g. keeping the banner clear of a side column.
 */
export function Toast({ text, onDismiss, placement, className }: { text: string | null; onDismiss: () => void; placement: ToastPlacement; className?: string }) {
  return (
    <div aria-live="polite" role="status" className={cn("pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4", PLACEMENT_CLASS[placement], className)}>
      {text !== null && (
        <button
          type="button"
          onClick={onDismiss}
          className="pointer-events-auto flex min-h-16 items-center gap-3 rounded-key border border-primary bg-primary px-5 py-1 text-lg font-semibold text-on-primary shadow-toast active:scale-[0.98]"
        >
          <CheckCircle2 className="size-6 shrink-0" aria-hidden />
          <span className="num">{text}</span>
        </button>
      )}
    </div>
  );
}
