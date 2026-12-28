import { TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/Card";
import type { PriceMismatchDto } from "@/lib/admin/types";
import { formatCount, formatPricePerKg } from "@/lib/money";
import { shopName, type Shop } from "@/lib/shops";

const LINE_WORDS = { one: "línea", other: "líneas" } as const;

/** Today's sale lines charged at another price than the list price at the moment they were recorded. */
export function PriceMismatches({ mismatches, shops }: { mismatches: readonly PriceMismatchDto[]; shops: readonly Shop[] }) {
  if (mismatches.length === 0) return <Card className="p-4 text-ink-muted">Todo se ha cobrado al precio de lista.</Card>;
  return (
    <Card className="p-4">
      <ul className="flex flex-col divide-y divide-line">
        {mismatches.map((m) => (
          <li key={`${m.shop_id}-${m.product_id}-${m.sold_price_per_kg}-${m.list_price_per_kg}`} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <TriangleAlert className="mt-1 size-5 shrink-0 text-alert" aria-hidden />
            <div className="min-w-0">
              <p className="font-bold">
                {m.product_name} en {shopName(shops, m.shop_id)}
              </p>
              <p className="num text-sm text-ink-muted">
                Cobrado a {formatPricePerKg(m.sold_price_per_kg)} en vez de {formatPricePerKg(m.list_price_per_kg)} en {formatCount(m.lines, LINE_WORDS)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
