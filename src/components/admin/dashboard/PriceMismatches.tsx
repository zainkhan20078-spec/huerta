import { displayShopName } from "@/components/pos/shop-display-name";
import { keepTogether } from "@/lib/admin/figures";
import type { PriceMismatchDto } from "@/lib/admin/dashboard";
import { offListReason } from "@/lib/day-close/review";
import { toCents } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { CountPill } from "../CountPill";
import { MoreRows } from "../MoreRows";

/** Rows shown before "Ver los otros N". */
const SHOWN = 10;

/** Today's sales charged at another price than the list's at the moment they were recorded. */
export function PriceMismatches({ mismatches, shops, sold, everyShop }: { mismatches: readonly PriceMismatchDto[]; shops: readonly Shop[]; sold: boolean; everyShop: boolean }) {
  const rows = (list: readonly PriceMismatchDto[]) => (
    <ul className="divide-y divide-line">
      {list.map((m) => (
        <li key={`${m.shop_id}-${m.product_id}-${m.sold_price_per_kg}-${m.list_price_per_kg}`} className="px-4 py-1.75">
          <p className="leading-5.5 font-semibold">
            {m.product_name}, {displayShopName(shops, m.shop_id)}
          </p>
          <p className="num text-sm text-ink-muted">{keepTogether(offListReason({ lines: m.lines, soldPriceCents: toCents(m.sold_price_per_kg), listPriceCents: toCents(m.list_price_per_kg) }))}</p>
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-labelledby="mismatch-heading">
      <h2 id="mismatch-heading" className="mb-3 flex items-center gap-2 text-xl font-bold">
        Precios distintos hoy
        <CountPill count={mismatches.length} />
      </h2>
      {mismatches.length === 0 ? (
        <p className="text-ink-muted">{!sold ? "Sin ventas que comparar todavía." : everyShop ? "Todo se ha cobrado al precio de lista." : "En las tablets todo se ha cobrado al precio de lista."}</p>
      ) : (
        <div className="rounded-card border border-line bg-surface">
          {rows(mismatches.slice(0, SHOWN))}
          <MoreRows count={Math.max(0, mismatches.length - SHOWN)}>{rows(mismatches.slice(SHOWN))}</MoreRows>
        </div>
      )}
    </section>
  );
}
