import { ChevronRight, Truck } from "lucide-react";
import Link from "next/link";
import { formatCount } from "@/lib/money";

/** "Descarga y precios": the way to the review screen, with how many drafts wait to be published. */
export function UnloadingLink({ draftCount }: { draftCount: number }) {
  return (
    <Link
      href="/admin/unloading"
      className="flex min-h-20 items-center gap-4 rounded-key border border-line bg-surface px-5 py-3 shadow-key active:scale-[0.98] active:bg-canvas active:shadow-none"
    >
      <Truck className="size-8 shrink-0 text-primary" aria-hidden />
      <span className="flex-1">
        <span className="block text-xl font-semibold">Descarga y precios</span>
        <span className="num block text-ink-muted">
          {draftCount === 0
            ? "No hay productos pendientes de publicar"
            : `${formatCount(draftCount, { one: "producto pendiente", other: "productos pendientes" })} de publicar`}
        </span>
      </span>
      <ChevronRight className="size-7 shrink-0 text-ink-muted" aria-hidden />
    </Link>
  );
}
