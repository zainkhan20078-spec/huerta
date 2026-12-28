import { CheckCheck } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatCount, formatInt } from "@/lib/money";

/**
 * Sticky bottom action: "Publicar en las 3 tiendas" with the number of drafts. The
 * inner box is the admin layout's container (mx-auto max-w-5xl px-4), so the bar lines
 * up with the cards above it. The owner toast sits just above it (ToastPlacement "owner").
 */
export function PublishBar({ count, blocked, onOpen }: { count: number; blocked: number; onOpen: () => void }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4">
        {blocked > 0 && (
          <p role="alert" className="num text-center text-sm font-semibold text-alert-ink">
            {formatCount(blocked, { one: "producto tiene", other: "productos tienen" })} un precio no válido
          </p>
        )}
        <Button variant="primary" size="xl" fullWidth disabled={count === 0} onClick={onOpen} icon={<CheckCheck className="size-7 shrink-0" aria-hidden />}>
          <span className="text-lg leading-tight sm:text-xl">Approve &amp; Push to All 3 Cajas</span>
          <Badge tone="neutral" size="md" shape="pill">
            {formatInt(count)}
            <span className="sr-only"> productos</span>
          </Badge>
        </Button>
      </div>
    </div>
  );
}
