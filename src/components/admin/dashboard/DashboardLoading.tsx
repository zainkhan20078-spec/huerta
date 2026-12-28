import { InEnglish } from "@/components/demo/InEnglish";
import { Blank } from "@/components/ui/Blank";
import { cn } from "@/lib/cn";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";

/** A table to come: `head` and `row` are the heights of its lines. */
function Rows({ count, columns, head = "h-9", row = "h-9", className }: { count: number; columns: number; head?: string; row?: string; className?: string }) {
  return (
    <div className={cn("divide-y divide-line rounded-card border border-line bg-surface", className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={cn("box-content flex items-center justify-between gap-4 px-4", i === 0 ? head : row)}>
          {Array.from({ length: columns }, (_, c) => (
            <Blank key={c} className="h-4 w-16 max-sm:w-10" />
          ))}
        </div>
      ))}
    </div>
  );
}

/** The frame of the day's sales while they are under way, as DashboardScreen draws them. The transfers above it are never awaited: they come with the page. */
export function DashboardLoading() {
  return (
    <div role="status">
      <span className="sr-only">Cargando las ventas de hoy</span>
      <div aria-hidden className="flex flex-col gap-8">
        <div className="grid gap-8 min-[72rem]:grid-cols-[minmax(0,62rem)_22.5rem] min-[72rem]:grid-rows-[auto_1fr] min-[72rem]:gap-x-10">
          <div>
            <div className="grid grid-cols-1 items-center gap-y-2 lg:flex lg:gap-x-3">
              <div className="contents lg:block lg:flex-1">
                <p className="text-2xl font-bold lg:text-3xl">Hoy</p>
                <Blank className="h-6 w-32 lg:mt-1" />
                <InEnglish className="lg:mt-1">{SCREENS_IN_ENGLISH.dashboard}</InEnglish>
              </div>
              <Blank className="h-16 w-41 rounded-key" />
            </div>
            {/* The sum: down the page up to 44rem of width, across it from there. */}
            <Blank className="mt-4 h-49.25 rounded-card min-[47rem]:h-30" />
            <Rows count={5} columns={6} head="h-13.5" row="h-8.75" className="mt-3 max-sm:hidden" />
            <Rows count={6} columns={4} head="h-8.5" row="h-14" className="mt-3 sm:hidden" />
            <div className="mt-4 flex flex-wrap gap-3">
              <Blank className="h-6 w-40 sm:hidden" />
              <Blank className="h-16 w-84 rounded-key max-sm:w-full" />
              <Blank className="h-16 w-66 rounded-key max-sm:w-full" />
            </div>
          </div>
          <div className="grid content-start gap-8 md:max-[71.99rem]:grid-cols-2 md:max-[71.99rem]:gap-x-10 min-[72rem]:row-span-2">
            <Blank className="h-20 rounded-key" />
            <div>
              <p className="mb-3 text-xl font-bold">Precios distintos hoy</p>
              <Blank className="h-6 w-64" />
            </div>
          </div>
          <div className="max-w-[62rem]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xl font-bold">Últimos 7 días</p>
              <Blank className="h-16.5 w-73.5 rounded-key max-sm:w-full" />
            </div>
            <Rows count={8} columns={5} row="h-8.75" />
          </div>
        </div>
      </div>
    </div>
  );
}
