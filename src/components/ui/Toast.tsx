import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Where the toast sits, so it never covers what the screen is for:
 * - "bottom": the till, whose live weight readout is at the top.
 * - "below-header": owner screens, just under the Encargado header (measured: it ends at 175 px on
 *   phones and 99 px from md), so the Resumen/Descarga tabs stay tappable and the fixed Publicar bar
 *   at the bottom stays clear. Keep these offsets in step with src/app/admin/layout.tsx.
 */
export type ToastPlacement = "below-header" | "bottom";

const PLACEMENT_CLASS: Record<ToastPlacement, string> = { "below-header": "top-48 md:top-28", bottom: "bottom-4" };

/**
 * Short success banner, centred across the screen (e.g. "15 cajas → Shop 2").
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
          className="pointer-events-auto flex min-h-16 items-center gap-3 rounded-2xl border border-primary bg-primary px-5 text-lg font-semibold text-on-primary active:scale-[0.98]"
        >
          <CheckCircle2 className="size-6 shrink-0" aria-hidden />
          <span className="num">{text}</span>
        </button>
      )}
    </div>
  );
}
