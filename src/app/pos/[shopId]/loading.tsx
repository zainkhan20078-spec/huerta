import { Blank } from "@/components/ui/Blank";
import { SALE_TABS } from "@/components/pos/sale-tabs";

const TILE_COUNT = 12;

/**
 * Shown the moment a till is opened, while the server loads the stock: the till's own frame
 * (top bar, tabs, tiles at their final height, the ticket), so nothing moves when it arrives.
 */
export default function PosLoading() {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <p role="status" className="sr-only">
        Abriendo la caja…
      </p>
      <div aria-hidden className="flex flex-col gap-2 border-b border-line bg-surface px-4 py-2 max-sm:px-3 max-sm:py-1.5">
        <div className="flex h-16 items-center gap-4">
          <span className="text-2xl font-bold max-sm:text-sm">Caja</span>
          <Blank className="h-12 w-40" />
          <Blank className="ml-auto size-16" />
        </div>
        <Blank className="h-16 w-full sm:w-96" />
      </div>
      <div aria-hidden className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-3 max-sm:gap-2 max-sm:p-2">
          <div className="grid grid-cols-4 gap-px overflow-hidden rounded-key border border-line bg-line xl:flex">
            {SALE_TABS.map((t) => (
              <span key={t.value} className="flex min-h-16 items-center justify-center bg-surface px-1 text-center text-base leading-5 font-semibold xl:flex-auto">
                {t.label}
              </span>
            ))}
            <span className="bg-surface xl:hidden" />
          </div>
          <div className="grid auto-rows-max grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 overflow-hidden max-sm:grid-cols-2 max-sm:gap-2">
            {Array.from({ length: TILE_COUNT }, (_, i) => (
              <div key={i} className="overflow-hidden rounded-card border border-line bg-surface">
                <Blank className="aspect-[4/3] w-full rounded-none" />
                <div className="h-8" />
              </div>
            ))}
          </div>
        </div>
        <div className="hidden flex-col border-l border-line bg-surface lg:flex lg:w-[24rem] xl:w-[26rem]">
          <span className="flex min-h-16 items-center border-b border-line px-4 text-xl font-bold">Ticket</span>
          <Blank className="mx-4 mt-auto mb-3 h-44" />
        </div>
      </div>
    </div>
  );
}
