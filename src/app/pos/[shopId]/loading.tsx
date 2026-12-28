import { Spinner } from "@/components/ui/Spinner";

const TILE_COUNT = 12;

/**
 * Shown the moment a till is opened from the launcher, while the server loads the
 * stock. Same frame as the till: top bar, a grid of 4:3 tiles, the ticket column.
 */
export default function PosLoading() {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <header className="flex h-40 shrink-0 items-center justify-center border-b border-line bg-surface px-4">
        <Spinner label="Abriendo la caja…" />
      </header>
      <div className="flex min-h-0 flex-1">
        <div aria-hidden className="grid flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 overflow-hidden p-3 max-sm:grid-cols-2 max-sm:gap-2 max-sm:p-2">
          {Array.from({ length: TILE_COUNT }, (_, i) => (
            <div key={i} className="aspect-[4/3] rounded-card bg-line motion-safe:animate-pulse" />
          ))}
        </div>
        <div aria-hidden className="hidden border-l border-line bg-surface lg:block lg:w-[24rem] xl:w-[26rem]" />
      </div>
    </div>
  );
}
