import { NOTHING, signed, UNKNOWN, int } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import type { PurchaseRow } from "@/lib/purchase/types";

/**
 * The change to the usual order: "+5", "−1", "–" for none, "s/d" without a usual order. A large
 * one is amber; every one has its padding, so the figures end on one edge.
 */
export function Change({ row }: { row: PurchaseRow }) {
  const text = row.deltaCrates === null ? UNKNOWN : row.deltaCrates === 0 ? NOTHING : signed(row.deltaCrates, int);
  const none = row.deltaCrates === null || row.deltaCrates === 0;
  return <span className={cn("num -mr-2 inline-block rounded-tag px-2 py-0.5", none ? "text-ink-muted" : "font-bold", row.bigChange && "bg-warn-soft text-warn-ink")}>{text}</span>;
}
