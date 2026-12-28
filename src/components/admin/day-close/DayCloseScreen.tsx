import { Boxes } from "lucide-react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Notice } from "@/components/ui/Notice";
import { NOT_OPENED_NAME } from "@/lib/closing-days";
import type { ShopId } from "@/lib/contracts";
import { keepTogether } from "@/lib/admin/figures";
import { seenOf } from "@/lib/day-close/changed";
import { YESTERDAY_UNTIL_HOUR } from "@/lib/day-close/day";
import { dayShopTable } from "@/lib/day-close/shop-table";
import type { DayCloseView } from "@/lib/day-close/types";
import { daySums, isQuietClosedDay, smallPrint, togetherSentence } from "@/lib/day-close/words";
import { formatLongDayEs, formatTimeMadrid } from "@/lib/time";
import { RefreshButton } from "../RefreshButton";
import { ScreenHead } from "../ScreenHead";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";
import { SlateSum } from "../sum/SlateSum";
import { ChangedSinceSeen } from "./ChangedSinceSeen";
import { DayKeys } from "./DayKeys";
import { ProductLedger } from "./ProductLedger";
import { ReviewList, type ReviewLinks } from "./ReviewList";
import { ShopSumTable } from "./ShopSumTable";
import { StockFixes } from "./StockFixes";
import { VerdictLine } from "./VerdictLine";

export interface DayCloseScreenProps {
  view: DayCloseView;
  today: string;
  /** The day shown without a ?dia=: yesterday before 06:00. */
  defaultDay: string;
  now: Date;
  /** Why another day than the asked one is shown. */
  problem: string | null;
  /** The next step, and where each notice is put right. A screen that is switched off is not offered. */
  buying: { href: string; label: string } | null;
  links: ReviewLinks;
}

/** The title of the day, with the year when it is another one. */
export function dayCloseTitle(day: string, today: string): string {
  return `Cierre del ${formatLongDayEs(day)}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` de ${day.slice(0, 4)}`}`;
}

/**
 * The day as a sum: does it add up, the day in kilos and in euros on slate, then the same by
 * shop, what needs a look and every product.
 */
export function DayCloseScreen({ view, today, defaultDay, now, problem, buying, links }: DayCloseScreenProps) {
  const { day } = view;
  const sums = daySums(view);
  const quiet = isQuietClosedDay(view);
  return (
    <>
      <ScreenHead
        title={dayCloseTitle(day, today)}
        lead={
          <>
            <VerdictLine view={view} asOf={formatTimeMadrid(now)} />
            {day !== today && day === defaultDay && (
              <p className="text-sm text-ink-muted">Hasta las {String(YESTERDAY_UNTIL_HOUR).padStart(2, "0")}:00 se abre el día de ayer.</p>
            )}
          </>
        }
        english={SCREENS_IN_ENGLISH.dayClose}
        keys={<DayKeys day={day} today={today} defaultDay={defaultDay} />}
        wideKeys={view.openDay && <RefreshButton />}
        wideKeysClassName="max-[71.99rem]:hidden"
        next={
          buying && (
            <ButtonLink href={buying.href} variant="primary" size="lg" icon={<Boxes className="size-6" aria-hidden />} className="max-lg:w-full">
              {buying.label}
            </ButtonLink>
          )
        }
      />
      {problem !== null && (
        <div className="mt-3 max-w-[40rem]">
          <Notice tone="info">{problem}</Notice>
        </div>
      )}
      <StockFixes
        day={day}
        fixes={view.stockFixes.map((f) => ({ shopId: view.shops[f.shopIndex].id as ShopId, shopName: view.shops[f.shopIndex].name, day: f.day, canMarkClosed: f.canMarkClosed }))}
        notOpened={view.shops.filter((s) => s.closure === NOT_OPENED_NAME).map((s) => ({ shopId: s.id as ShopId, shopName: s.name }))}
      />
      <ChangedSinceSeen day={day} now={seenOf(view, now)} />
      {!quiet && (
        <>
          {sums.length > 0 && (
            <div className="mt-4 lg:mt-5">
              <SlateSum label="La cuenta del día" sums={sums} />
            </div>
          )}
          {/* Up to 1152 px there is no room for it beside the title: it goes under the sum, which comes first. */}
          {view.openDay && (
            <div className="mt-4 min-[72rem]:hidden print:hidden">
              <RefreshButton />
            </div>
          )}
          {/* On paper the day is one page: its sums, and both lists side by side. The products are in the CSV. */}
          <div className="mt-7 grid gap-7 lg:mt-8 lg:grid-cols-[minmax(0,10fr)_minmax(0,11fr)] lg:items-start lg:gap-10 print:mt-5 print:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] print:items-start print:gap-5">
            <section aria-labelledby="shops-heading" className="max-lg:order-last print:order-first">
              <h2 id="shops-heading" className="mb-3 text-xl font-bold">
                Por tienda
              </h2>
              <ShopSumTable caption="Los kilos y los euros del día en cada tienda" shops={view.shops.map((s) => s.name)} groups={dayShopTable(view)} />
              <p className="num mt-2 text-sm text-ink-muted">
                <span className="font-semibold text-ink sm:hidden">{keepTogether(togetherSentence(view) ?? "")} </span>
                {keepTogether(smallPrint(view).join(" "))}
              </p>
            </section>
            <ReviewList items={view.review} links={links} />
          </div>
          <ProductLedger view={view} />
        </>
      )}
    </>
  );
}
