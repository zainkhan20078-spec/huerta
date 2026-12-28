import { TriangleAlert } from "lucide-react";
import { keepTogether } from "@/lib/admin/figures";
import type { PurchaseRow } from "@/lib/purchase/types";

/** What makes a row's figure doubtful, in a few words; the product's own sum says it in full. */
export function Doubt({ row }: { row: PurchaseRow }) {
  if (row.doubt === null) return null;
  return (
    <span className="flex items-start gap-1 text-sm text-warn-ink">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      {keepTogether(row.doubt)}
    </span>
  );
}
