import { InEnglish } from "@/components/demo/InEnglish";
import { Blank } from "@/components/ui/Blank";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";

/** The frame of the day close at its final size: title, sentence, slate and both tables. */
export function DayCloseLoading() {
  return (
    <div role="status">
      <span className="sr-only">Cargando el cierre</span>
      <div aria-hidden>
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 lg:flex">
          <div className="contents lg:block lg:min-w-0 lg:flex-1">
            <p className="text-2xl font-bold text-balance lg:text-3xl">Cierre del día</p>
            {/* The sentence of a day still open: two lines, one from 1320 px. */}
            <div className="col-span-full h-12 lg:mt-1 lg:h-14 min-[82.5rem]:h-7">
              <Blank className="h-6 max-w-[34rem]" />
            </div>
            <InEnglish className="col-span-full lg:mt-1">{SCREENS_IN_ENGLISH.dayClose}</InEnglish>
          </div>
          <div className="col-start-2 row-start-1 flex gap-2">
            <Blank className="size-16 rounded-key" />
            <Blank className="size-16 rounded-key" />
          </div>
          <Blank className="h-16 w-41 rounded-key max-[71.99rem]:hidden" />
          <Blank className="h-16 w-73 rounded-key max-lg:hidden" />
        </div>
        {/* The height of the two sums: down the page on phones, across it from lg. */}
        <Blank className="mt-4 h-103.25 rounded-card lg:mt-5 lg:h-61.75" />
        <Blank className="mt-4 h-16 w-41 rounded-key min-[72rem]:hidden" />
        <div className="mt-7 grid gap-7 lg:mt-8 lg:grid-cols-[minmax(0,10fr)_minmax(0,11fr)] lg:gap-10">
          {["Por tienda", "Por revisar"].map((heading) => (
            <div key={heading} className={heading === "Por tienda" ? "max-lg:order-last" : undefined}>
              <p className="mb-3 text-xl font-bold">{heading}</p>
              <div className="divide-y divide-line rounded-card border border-line bg-surface">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className={heading === "Por tienda" ? "flex h-9 items-center justify-between px-4" : "flex h-14 items-center justify-between px-4"}>
                    <Blank className="h-4 w-28" />
                    <Blank className="h-4 w-20" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
