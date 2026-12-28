import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { keepTogether } from "@/lib/admin/figures";
import type { PurchaseWarning } from "@/lib/purchase/words";
import { cn } from "@/lib/cn";

/** What makes the figures come out low, in one amber notice however many there are. */
export function PurchaseWarnings({ warnings, className }: { warnings: readonly PurchaseWarning[]; className?: string }) {
  if (warnings.length === 0) return null;
  return (
    <ul role="status" className={cn("num flex max-w-[40rem] flex-col gap-2 rounded-card border border-warn/40 bg-warn-soft px-4 py-3 text-warn-ink", className)}>
      {warnings.map((w) => (
        <li key={w.text} className="flex gap-2">
          <TriangleAlert className="size-6 shrink-0" aria-hidden />
          <span>
            {keepTogether(w.text)}{" "}
            {w.link && (
              <Link href={w.link.href} className="font-semibold whitespace-nowrap underline underline-offset-3">
                {w.link.label}
              </Link>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
