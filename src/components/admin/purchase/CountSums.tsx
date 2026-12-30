"use client";

import { usePathname } from "next/navigation";
import { voidCounts } from "@/components/admin/day-close/actions";
import { MoreRows } from "@/components/admin/MoreRows";
import { UndoRow } from "@/components/admin/UndoRow";
import { shortDay } from "@/lib/closing/closing-day";
import { kg, NOTHING, signed } from "@/lib/admin/figures";
import { shopsObject } from "@/lib/admin/shop-words";
import { loginHref } from "@/lib/auth/login-href";
import { formatCount } from "@/lib/money";
import { shortDate } from "@/lib/purchase/words";
import type { PurchaseRow, PurchaseView, RowEstimate } from "@/lib/purchase/types";
import { madridToday } from "@/lib/time";

type ShopCounts = RowEstimate["counts"][number];

const when = (at: string) => shortDate(madridToday(new Date(at)));

/** One term of the sum between two counts. */
const Term = ({ label, value }: { label: string; value: string }) => (
  <p className="num flex justify-between gap-3">
    <span>{label}</span>
    <span className="font-semibold whitespace-nowrap">{value}</span>
  </p>
);

function Counted({ label, point, shop, product, view }: { label: string; point: ShopCounts["first"]; shop: string; product: string; view: PurchaseView }) {
  const path = usePathname();
  const ids = view.countIds?.[point.id] ?? [point.id];
  return (
    <ul>
      <UndoRow
        signInHref={loginHref(path)}
        undo={{ question: `¿Anular el recuento de ${product} en ${shopsObject([shop])}?`, text: "La compra se vuelve a calcular sin él.", verb: "Anular recuento", run: () => voidCounts({ ids }) }}
      >
        <Term label={`${label} ${when(point.at)}`} value={`${kg(point.grams)} kg`} />
      </UndoRow>
    </ul>
  );
}

/** "Los recuentos de la Tienda 3": how much left the shelf between two counts, and the key that takes a wrong one back. */
export function CountSums({ row, view }: { row: PurchaseRow; view: PurchaseView }) {
  return (
    <>
      {row.estimate?.counts.map((c) => (
        <details key={c.shopId} className="border-t border-line px-5">
          <summary className="flex min-h-16 cursor-pointer items-center font-semibold">Los recuentos de {shopsObject([c.shop])}</summary>
          <div className="pb-3">
            <Counted label="Había el" point={c.first} shop={c.shop} product={row.name} view={view} />
            <Term label="+ Entró" value={c.received === 0 ? NOTHING : `${kg(c.received)} kg`} />
            <Term label="± Traspasos" value={c.transfers === 0 ? NOTHING : `${signed(c.transfers, kg)} kg`} />
            <Term label="− Merma" value={c.waste === 0 ? NOTHING : `${kg(c.waste)} kg`} />
            <Counted label="− Quedaba el" point={c.last} shop={c.shop} product={row.name} view={view} />
            <div className="border-t border-ink pt-1">
              <Term label={`= Salió en ${formatCount(c.days, { one: "día abierto", other: "días abiertos" })}`} value={`${kg(c.grams)} kg`} />
            </div>
          </div>
        </details>
      ))}
    </>
  );
}

/** "El domingo 27", "Hoy". */
const countedOn = (day: string, today: string) => (day === today ? "Hoy" : `El ${shortDay(day)}`);

/** How many of the doubtful counts stand above the list: more would push it screens down on a phone. */
const DOUBTFUL_SHOWN = 2;

/** Counts of the last evening that cannot be right: each can be taken back here, and the order is worked out again. */
export function DoubtfulCounts({ view }: { view: PurchaseView }) {
  const path = usePathname();
  if (!view.oddCounts || view.oddCounts.length === 0) return null;
  const rowsOf = (counts: NonNullable<PurchaseView["oddCounts"]>) => (
    <ul>
      {counts.map((c) => (
        <UndoRow
          key={`${c.shop}:${c.product}`}
          signInHref={loginHref(path)}
          undo={
            c.ids.length === 0
              ? null
              : { question: `¿Anular el recuento de ${c.product} en ${shopsObject([c.shop])}?`, text: "La compra se vuelve a calcular sin él.", verb: "Anular recuento", run: () => voidCounts({ ids: c.ids }) }
          }
        >
          <p>
            <span className="font-semibold">
              {c.shop}, {c.product}:
            </span>{" "}
            {/* The day of the count, and what the record says since: without them it reads as today's. */}
            {countedOn(c.day, view.today)} {c.words}
            {c.now !== undefined && ` Ahora el registro dice ${kg(c.now)} kg, con lo entrado y salido desde entonces.`} Si el recuento fue un error, anúlalo: cambia esta compra.
          </p>
        </UndoRow>
      ))}
    </ul>
  );
  return (
    <section aria-label="Recuentos que no pueden ser" className="mt-3 max-w-[40rem] rounded-card border border-line bg-surface [&_ul]:px-4">
      {rowsOf(view.oddCounts.slice(0, DOUBTFUL_SHOWN))}
      <MoreRows count={view.oddCounts.slice(DOUBTFUL_SHOWN).length}>{rowsOf(view.oddCounts.slice(DOUBTFUL_SHOWN))}</MoreRows>
    </section>
  );
}
