import { ChevronDown, ChevronRight } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { eur, keepTogether, kg, signed } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import type { ReviewItem, ReviewTarget } from "@/lib/day-close/review";
import { REVIEW_ID } from "./VerdictLine";

const SHOWN = 10;

/** Where each kind is put right; a screen that is switched off is not offered. */
export type ReviewLinks = Partial<Record<ReviewTarget, string>>;

function Amount({ item }: { item: ReviewItem }) {
  if (item.amount === null) return null;
  const money = "cents" in item.amount;
  // Only what may go either way shows a plus: a difference in money or between the records.
  const text = "cents" in item.amount ? signed(item.amount.cents, eur) : item.kind === "difference" ? signed(item.amount.amount, kg) : kg(item.amount.amount);
  return (
    <span className={cn("num font-semibold whitespace-nowrap", item.tone === "error" && "text-alert-ink")}>
      <span className="cartel text-2xl leading-7">{text}</span> {money ? "€" : "kg"}
    </span>
  );
}

function Item({ item, href }: { item: ReviewItem; href: string | undefined }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block leading-5.5 font-semibold">{keepTogether(item.title)}</span>
        <span className="num block text-sm text-balance text-ink-muted">{keepTogether(item.reason)}</span>
      </span>
      <Amount item={item} />
    </>
  );
  if (href === undefined) return <div className="flex min-h-14 items-center gap-3 py-1.75 pr-10 pl-4">{body}</div>;
  return (
    <Link href={href} className="flex min-h-16 items-center gap-3 rounded-card py-1.75 pr-2 pl-4 focus-visible:-outline-offset-4 active:bg-canvas">
      {body}
      <ChevronRight className="-ml-1 size-6 shrink-0 text-ink-muted" aria-hidden />
    </Link>
  );
}

/** "Por revisar": every exception of the day, worst first, its figure on the right edge. */
export function ReviewList({ items, links }: { items: readonly ReviewItem[]; links: ReviewLinks }) {
  const row = (item: ReviewItem, i: number) => (
    <li key={`${item.kind}-${item.productId}-${item.shopIndex}-${i}`}>
      <Item item={item} href={item.goesTo === null ? undefined : links[item.goesTo]} />
    </li>
  );
  const rest = items.slice(SHOWN);
  return (
    <section id={REVIEW_ID} aria-labelledby="review-heading" className="scroll-mt-[calc(var(--demo-strip,0px)+1rem)]">
      <h2 id="review-heading" className="mb-3 flex items-center gap-2 text-xl font-bold">
        Por revisar
        {items.length > 0 && (
          <Badge tone="neutral" shape="pill">
            {items.length}
          </Badge>
        )}
      </h2>
      {items.length === 0 ? (
        <p className="text-ink-muted">Nada por revisar: sin stock en negativo ni merma alta, y todo al precio de lista.</p>
      ) : (
        <div className="rounded-card border border-line bg-surface">
          <ol className="divide-y divide-line">{items.slice(0, SHOWN).map(row)}</ol>
          {rest.length > 0 && (
            <details className="group border-t border-line">
              <summary className="flex min-h-16 cursor-pointer list-none items-center gap-2 rounded-card px-4 font-semibold select-none focus-visible:-outline-offset-4 active:bg-canvas [&::-webkit-details-marker]:hidden">
                {rest.length === 1 ? "Ver el otro" : `Ver los otros ${rest.length}`}
                <ChevronDown className="size-6 shrink-0 text-ink-muted group-open:rotate-180" aria-hidden />
              </summary>
              <ol className="divide-y divide-line border-t border-line">{rest.map(row)}</ol>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
