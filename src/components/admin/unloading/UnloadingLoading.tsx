import { InEnglish } from "@/components/demo/InEnglish";
import { Blank } from "@/components/ui/Blank";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";

/** The frame of the unloading screen with something to publish: title, keys, the list's head and its first rows. */
export function UnloadingLoading() {
  return (
    <div role="status">
      <span className="sr-only">Cargando la descarga</span>
      <div aria-hidden>
        <div className="grid grid-cols-1 items-center gap-y-2 lg:flex lg:gap-x-3">
          <div className="contents lg:block lg:flex-1">
            <p className="text-2xl font-bold lg:text-3xl">Descarga y precios</p>
            <Blank className="h-12 max-w-[34rem] sm:h-6 lg:mt-1 lg:max-[87.49rem]:h-12" />
            <InEnglish className="lg:mt-1">{SCREENS_IN_ENGLISH.unloading}</InEnglish>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3">
            <Blank className="h-16 w-58.75 rounded-key max-sm:w-full" />
            <Blank className="h-16 w-53 rounded-key max-sm:w-full" />
            <Blank className="h-16 w-51.25 rounded-key max-sm:col-span-2 max-sm:w-full" />
          </div>
        </div>
        <p className="mt-8 text-xl font-bold">Por publicar</p>
        <Blank className="mb-3 h-12 max-w-[30rem] sm:h-6" />
        <div className="rounded-card border border-line bg-surface">
          <div className="h-15 rounded-t-[7px] bg-pizarra max-md:hidden min-[87.5rem]:h-9" />
          <div className="h-10 bg-canvas" />
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex h-75 gap-4 border-t border-line px-4 py-2 md:h-43.75 min-[87.5rem]:h-26.5">
              <Blank className="aspect-[4/3] h-12 rounded-card md:h-22.5" />
              <div className="flex flex-col gap-2">
                <Blank className="h-5 w-32" />
                <Blank className="h-4 w-48" />
              </div>
              <Blank className="ml-auto h-16 w-80 rounded-key max-md:hidden" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
