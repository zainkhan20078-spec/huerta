import { ChevronRight, Truck } from "lucide-react";
import Link from "next/link";
import { formatCount } from "@/lib/money";

/** "Descarga y precios": the way to the review screen, with how many products wait for their price. */
export function UnloadingLink({ draftCount }: { draftCount: number }) {
  return (
    <Link
      href="/admin/unloading"
      className="flex min-h-20 items-center gap-4 rounded-key border border-line bg-surface py-3 pr-3 pl-4 shadow-key active:scale-[0.98] active:bg-canvas active:shadow-none"
    >
      <Truck className="size-7 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-lg leading-6 font-semibold">Descarga y precios</span>
        <span className="num block text-sm text-ink-muted">
          {draftCount === 0 ? "Nada pendiente de publicar" : `${formatCount(draftCount, { one: "producto pendiente", other: "productos pendientes" })} de publicar`}
        </span>
      </span>
      <ChevronRight className="size-7 shrink-0 text-ink-muted" aria-hidden />
    </Link>
  );
}
