import { InEnglish } from "@/components/demo/InEnglish";
import { Blank } from "@/components/ui/Blank";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";

/** The frame of "Funciones": title, search and the first group of switches. */
export function SettingsLoading() {
  return (
    <div role="status" className="max-w-[62rem]">
      <span className="sr-only">Cargando las funciones</span>
      <div aria-hidden>
        <div className="grid grid-cols-1 items-center gap-y-2 lg:flex lg:gap-x-3">
          <div className="contents lg:block lg:flex-1">
            <p className="text-2xl font-bold lg:text-3xl">Funciones</p>
            <Blank className="h-12 max-w-[38rem] sm:h-6 lg:mt-1" />
            <InEnglish className="lg:mt-1">{SCREENS_IN_ENGLISH.settings}</InEnglish>
          </div>
          <Blank className="h-16 w-79 max-w-full rounded-key" />
        </div>
        <Blank className="mt-4 h-16 rounded-key sm:max-w-80" />
        <p className="mt-8 mb-3 text-xl font-bold">Caja</p>
        <div className="divide-y divide-line rounded-card border border-line bg-surface md:pt-9">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex min-h-33 items-center justify-between gap-4 px-3 py-2 md:min-h-20 md:px-4">
              <div className="flex flex-col gap-2">
                <Blank className="h-5 w-40" />
                <Blank className="h-4 w-72 max-w-full" />
              </div>
              <Blank className="h-9 w-72 rounded-full max-md:hidden" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
