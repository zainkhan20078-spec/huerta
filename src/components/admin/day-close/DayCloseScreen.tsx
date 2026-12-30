import { Boxes } from "lucide-react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Notice } from "@/components/ui/Notice";
import { NOT_OPENED_NAME } from "@/lib/closing-days";
import type { ShopId } from "@/lib/contracts";
import { keepTogether } from "@/lib/admin/figures";
import { seenOf } from "@/lib/day-close/changed";
import { YESTERDAY_UNTIL_HOUR } from "@/lib/day-close/day";
import { shopEvenings } from "@/lib/day-close/evening";
import type { CountListView } from "@/lib/day-close/counts";
import type { ShopEvening } from "@/lib/day-close/shop-evening";
import { dayShopTable } from "@/lib/day-close/shop-table";
import type { DayCloseProduct, DayCloseView } from "@/lib/day-close/types";
import type { FeatureKey } from "@/lib/features/registry";
import { daySums, isQuietClosedDay, nothingToReview, smallPrint, togetherSentence } from "@/lib/day-close/words";
import { cn } from "@/lib/cn";
import { loginHref } from "@/lib/auth/login-href";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { formatLongDayEs, formatTimeMadrid } from "@/lib/time";
import { RefreshButton } from "../RefreshButton";
import { ScreenHead } from "../ScreenHead";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";
import { SlateSum } from "../sum/SlateSum";
import { ChangedSinceSeen } from "./ChangedSinceSeen";
import { CountList } from "./CountList";
import { DayKeys } from "./DayKeys";
import { ProductLedger } from "./ProductLedger";
import { ReviewList, type ReviewLinks } from "./ReviewList";
import { ShopEvenings } from "./ShopEvenings";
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
  /** The switches that add a column to "Las tiendas". */
  switchedOn?: readonly FeatureKey[];
  /** Each shop's evening; empty when it could not be read. */
  shopEvenings?: readonly ShopEvening[];
  /** The shop whose evening is open on arrival (?tienda=, from Resumen). */
  openShop?: number | null;
  /** "Recuento": what the day's counts changed; null where nothing was counted. */
  counts?: CountListView | null;
}

/** Without sales by product in any shop, only what came in, was binned or was counted says something. */
function listed(view: DayCloseView): DayCloseProduct[] {
  if (view.shops.some((s) => s.salesKnown && s.state !== "closed") || view.shops.every((s) => s.state === "closed")) return view.products;
  return view.products.filter((p) => p.shops.some((f) => f.received !== 0 || f.transferIn !== 0 || f.transferOut !== 0 || f.waste !== 0 || Object.keys(f.other).length > 0));
}

/** The title of the day, with the year when it is another one. */
export function dayCloseTitle(day: string, today: string): string {
  return `Cierre del ${formatLongDayEs(day)}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` de ${day.slice(0, 4)}`}`;
}

/**
 * The day as a sum: does it add up, the day in kilos and in euros on slate, then each shop's day
 * where there is something to say of it, what needs a look, the sums by shop and every product.
 */
export function DayCloseScreen({ view, today, defaultDay, now, problem, buying, links, switchedOn, shopEvenings: details, openShop = null, counts = null }: DayCloseScreenProps) {
  const { day } = view;
  const sums = daySums(view);
  const quiet = isQuietClosedDay(view);
  const evenings = shopEvenings(view, today, switchedOn);
  // "No abrió ese día" stands in the shop's row: the notice above does not offer it twice.
  const offered = (shopId: number, fixDay: string) => fixDay === day && (evenings?.rows.some((r) => r.shopId === shopId && r.notOpened) ?? false);
  const fixes = view.stockFixes.map((f) => {
    const { id, name } = view.shops[f.shopIndex];
    return { shopId: id as ShopId, shopName: name, day: f.day, canMarkClosed: f.canMarkClosed && !offered(id, f.day) };
  });
  const byShop = (
    <section aria-labelledby="shops-heading" className={evenings ? "lg:col-start-1" : "max-lg:order-last print:order-first"}>
      <h2 id="shops-heading" className="mb-3 text-xl font-bold">
        Por tienda
      </h2>
      <ShopSumTable caption="Los kilos y los euros del día en cada tienda" shops={view.shops.map((s) => s.name)} groups={dayShopTable(view)} />
      <p className="num mt-2 text-sm text-ink-muted">
        <span className="font-semibold text-ink sm:hidden">{keepTogether(togetherSentence(view) ?? "")} </span>
        {keepTogether(smallPrint(view).join(" "))}
      </p>
    </section>
  );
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
      <ChangedSinceSeen day={day} now={seenOf(view, now)} />
      {!quiet && sums.length > 0 && (
        <div className="mt-4 lg:mt-5">
          {/* With a scale in it the money is what covers every shop: it must not be below a phone's first screen. */}
          <SlateSum label="La cuenta del día" sums={sums} lastFirstOnPhones={view.summary.total.scaleCents !== 0} />
        </div>
      )}
      {/* Under the sum: what puts a shop right never pushes the day's figures off a phone. */}
      <StockFixes day={day} fixes={fixes} notOpened={view.shops.filter((s) => s.closure === NOT_OPENED_NAME).map((s) => ({ shopId: s.id as ShopId, shopName: s.name }))} />
      {!quiet && (
        <>
          {/* Up to 1152 px there is no room for it beside the title: it goes under the sum, which comes first. */}
          {view.openDay && (
            <div className="mt-4 min-[72rem]:hidden print:hidden">
              <RefreshButton />
            </div>
          )}
          {/* On paper the day is one page: its sums, and both lists side by side. The products are in the CSV. */}
          <div
            className={cn(
              "mt-7 grid gap-7 lg:mt-8 lg:grid-cols-[minmax(0,10fr)_minmax(0,11fr)] lg:items-start lg:gap-10 print:mt-5 print:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] print:items-start print:gap-5",
              // The list at the right runs beside both tables.
              evenings && "lg:grid-rows-[auto_1fr]",
            )}
          >
            {evenings ? (
              <>
                <div className="lg:col-start-1">
                  <ShopEvenings open={openShop} table={evenings} evenings={details} />
                </div>
                <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
                  <ReviewList items={view.review} links={links} empty={nothingToReview(view)} />
                </div>
                {byShop}
              </>
            ) : (
              <>
                {byShop}
                <ReviewList items={view.review} links={links} empty={nothingToReview(view)} />
              </>
            )}
          </div>
          {counts && (
            <div className="mt-7 lg:mt-8 print:hidden">
              <CountList view={counts} signInHref={loginHref(`${DAY_CLOSE_PATH}?dia=${day}`)} />
            </div>
          )}
          <ProductLedger view={{ ...view, closings: undefined, products: listed(view) }} />
          {view.unitProducts && view.units && <ProductLedger title="Envasados, en unidades" view={{ ...view, closings: undefined, products: view.unitProducts, kilos: view.units }} />}
        </>
      )}
    </>
  );
}
