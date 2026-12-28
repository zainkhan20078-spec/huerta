import { Blank } from "@/components/ui/Blank";
import { SALE_TABS } from "@/components/pos/sale-tabs";

const TILE_COUNT = 12;

/**
 * Shown the moment a till is opened, while the server loads the stock: the till's own frame at
 * its final sizes (top bar, the demo's practice scale, tabs, tiles, the ticket), so nothing
 * moves when it arrives.
 */
export default function PosLoading() {
  const demo = process.env.PUBLIC_DEMO === "1";
  return (
    <div className="flex min-h-dvh flex-col bg-canvas tall:h-dvh tall:overflow-hidden">
      <p role="status" className="sr-only">
        Abriendo la caja…
      </p>
      <div aria-hidden className="flex flex-col gap-2 border-b border-line bg-surface px-4 py-2 max-sm:gap-1 max-sm:px-3 max-sm:py-1 low:flex-row low:items-center low:px-2 low:py-1">
        <div className="flex h-16 items-center gap-4 max-sm:gap-2 low:contents">
          <span className="text-2xl font-bold max-sm:text-sm">Caja</span>
          <Blank className="h-12 w-40 max-sm:flex-1" />
          <Blank className="ml-auto size-16" />
          {demo && <Blank className="h-16 w-16 sm:w-28" />}
        </div>
        <Blank className="h-16.5 w-full sm:w-96 low:flex-1" />
      </div>
      {demo && (
        <div aria-hidden className="border-b border-line bg-surface px-4 py-1 max-sm:px-2 max-sm:py-0.5 low:hidden">
          <Blank className="h-16 w-full" />
        </div>
      )}
      <div aria-hidden className="flex min-h-0 flex-1 flex-col tall:lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-3 max-sm:gap-1 max-sm:px-1 max-sm:py-0.5 low:gap-1.5 low:px-2 low:py-0.5">
          {/* The till's tabs (SaleTabBar): two rows of four, or one with the "A–Z" place. */}
          <div className="@container low:[container-type:normal]">
            <div className="@[46rem]:flex @[46rem]:gap-2 low:flex low:overflow-hidden">
              <div className="grid grid-cols-4 gap-px overflow-hidden rounded-key border border-line bg-line @[46rem]:flex @[46rem]:min-w-0 @[46rem]:flex-1 low:flex low:shrink-0">
                {SALE_TABS.map((t, i) => (
                  <span
                    key={t.value}
                    className={`flex min-h-16 items-center justify-center bg-surface px-1 text-center text-base leading-5 font-semibold @[46rem]:flex-auto @[46rem]:px-2 @[46rem]:text-lg low:px-3 ${i === SALE_TABS.length - 1 ? "@max-[46rem]:col-span-2" : ""}`}
                  >
                    {t.label}
                  </span>
                ))}
              </div>
              <span className="hidden w-18 @[46rem]:block" />
            </div>
          </div>
          <div className="grid auto-rows-max grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 overflow-hidden max-sm:grid-cols-2 max-sm:gap-2 low:grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] low:gap-2">
            {Array.from({ length: TILE_COUNT }, (_, i) => (
              <div key={i} className="overflow-hidden rounded-card border border-line bg-surface">
                <Blank className="aspect-[4/3] w-full rounded-none max-[24rem]:aspect-[3/2] low:aspect-[3/2]" />
                <div className="h-8" />
              </div>
            ))}
          </div>
        </div>
        <div className="hidden flex-col border-l border-line bg-surface tall:lg:flex tall:lg:w-[24rem] tall:xl:w-[26rem]">
          <span className="flex min-h-16 items-center border-b border-line px-4 text-xl font-bold">Ticket</span>
          <Blank className="mx-4 mt-auto mb-3 h-44" />
        </div>
      </div>
    </div>
  );
}
