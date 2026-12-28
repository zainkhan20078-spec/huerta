import { InEnglish } from "@/components/demo/InEnglish";
import { Blank } from "@/components/ui/Blank";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";

const HEAD = "bg-pizarra px-1.5 py-2 align-top text-sm font-semibold text-tiza";

/** The frame of the buying screen at its final size: the table from sm up, the market list on a phone. */
export function PurchaseLoading() {
  return (
    <div role="status">
      <span className="sr-only">Calculando la compra</span>
      <div aria-hidden className="max-sm:hidden">
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 lg:flex">
          <div className="contents lg:block lg:min-w-0 lg:flex-1">
            <p className="text-2xl font-bold lg:text-3xl">Compra</p>
            {/* When it was worked out and from what, and whether it can still move. */}
            <div className="col-span-full h-12 lg:mt-1 lg:h-18 min-[72rem]:h-12">
              <Blank className="h-5 max-w-[34rem]" />
            </div>
            <InEnglish className="col-span-full lg:mt-1">{SCREENS_IN_ENGLISH.purchase}</InEnglish>
          </div>
          <div className="col-start-2 row-start-1 flex gap-2">
            <Blank className="size-16 rounded-key" />
            <Blank className="h-16 w-41 rounded-key" />
            <Blank className="h-16 w-39 rounded-key" />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3 min-[68.75rem]:gap-x-10">
          <Blank className="h-19 w-132" />
          <div className="max-w-[30rem] min-w-[23rem] flex-1">
            <Blank className="mt-0.5 mb-2 h-4 w-64" />
            <Blank className="h-26.5 rounded-card" />
          </div>
        </div>
        <div className="mt-3 mb-3 flex flex-wrap items-center gap-3">
          <Blank className="h-16.5 w-85 rounded-key" />
          <Blank className="h-16 min-w-52 flex-1 rounded-key md:max-w-80" />
          <Blank className="ml-auto h-16 w-30.5 rounded-key" />
        </div>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] min-[72rem]:grid-cols-[minmax(0,1fr)_24.5rem]">
          <table className="w-full table-fixed border-separate border-spacing-0 rounded-card border border-line bg-surface">
            <colgroup>
              <col className="w-15 min-[72rem]:w-16" />
              <col className="w-[31%]" />
              <col />
              <col className="w-20 min-[72rem]:w-22" />
              <col className="w-34 lg:w-24 min-[72rem]:w-34" />
            </colgroup>
            <thead>
              <tr className="h-15">
                <th className={`${HEAD} rounded-tl-[7px] text-right`}>Cajas</th>
                <th className={`${HEAD} text-left`}>Producto</th>
                <th className={`${HEAD} text-left`}>Motivo</th>
                <th className={`${HEAD} text-right`}>Cambio</th>
                <th className={`${HEAD} rounded-tr-[7px] pr-4 text-right`}>En tiendas, cajas</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={5} className="h-10 border-t border-edge bg-canvas px-4">
                  <Blank className="h-4 w-52" />
                </td>
              </tr>
              {Array.from({ length: 9 }, (_, i) => (
                <tr key={i} className="h-16">
                  <td className="border-t border-line px-1.5">
                    <Blank className="ml-auto h-6 w-5" />
                  </td>
                  <td className="border-t border-line px-1.5">
                    <Blank className="h-4 w-32" />
                  </td>
                  <td className="border-t border-line px-1.5">
                    <Blank className="h-4 w-40 max-w-full" />
                  </td>
                  <td className="border-t border-line px-1.5">
                    <Blank className="ml-auto h-4 w-6" />
                  </td>
                  <td className="border-t border-line px-1.5 pr-4">
                    <Blank className="ml-auto h-4 w-8" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Blank className="h-148 rounded-card max-lg:hidden" />
        </div>
      </div>

      <div aria-hidden data-market className="-mx-4 -mt-4 sm:hidden">
        <style>{"@media (max-width:639px){body:has([data-market]) [data-admin-header]{display:none}}"}</style>
        <div className="border-b border-line bg-surface px-4 pt-2.5 pb-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-2xl font-bold">Compra</p>
              <Blank className="h-5 w-44" />
            </div>
            <Blank className="size-16 rounded-key" />
          </div>
          <Blank className="mt-1 h-9 w-56" />
          <Blank className="mt-1.5 h-2 rounded-full" />
        </div>
        <div className="flex flex-col gap-3 px-4 py-3">
          <InEnglish>{SCREENS_IN_ENGLISH.purchase}</InEnglish>
          <div>
            <Blank className="mt-0.5 mb-2 h-4 w-64" />
            <Blank className="h-26.5 rounded-card" />
          </div>
          <Blank className="h-16 rounded-key" />
        </div>
        <div className="flex h-10.5 items-end px-4 pb-2">
          <Blank className="h-5 w-32" />
        </div>
        <div className="divide-y divide-line border-y border-line bg-surface">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="grid min-h-16 grid-cols-[4rem_2rem_1fr_auto] items-center gap-x-2 pr-4 pl-1">
              <span className="mx-auto size-8 rounded-tag border-2 border-line" />
              <Blank className="ml-auto h-6 w-5" />
              <Blank className="h-4 w-36" />
              <Blank className="h-4 w-6" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
