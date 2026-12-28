import { Notice } from "@/components/ui/Notice";
import type { DayCloseProduct, DayCloseShop, DayCloseView, Source, SourceGap } from "@/lib/day-close/types";
import { formatCount, formatEur, formatInt } from "@/lib/money";
import { formatQuantity, type Unit } from "@/lib/quantity";

/**
 * "Does the day add up?" per shop, and every disagreement spelled out. It only speaks for
 * the records (nobody counted the produce), and a shop without sales per product gets no
 * verdict at all.
 */

const SOURCE_TEXT: Record<Source, { record: string; ledger: string }> = {
  sold: { record: "vendido según los tiques", ledger: "según el stock" },
  received: { record: "recibido según las descargas publicadas", ledger: "según el stock" },
  transferIn: { record: "traspasos aprobados que entran", ledger: "según el stock" },
  transferOut: { record: "traspasos aprobados que salen", ledger: "según el stock" },
};

const SHOWN = 20;

const signed = (amount: number, unit: Unit) => `${amount > 0 ? "+" : ""}${formatQuantity({ amount, unit })}`;

const list = new Intl.ListFormat("es-ES", { type: "conjunction" });
const names = (shops: readonly DayCloseShop[]) => list.format(shops.map((s) => s.name));

interface Difference {
  product: DayCloseProduct;
  shopIndex: number;
  /** null for a shop without sales data: only its records can disagree. */
  difference: number | null;
  gaps: SourceGap[];
}

function differences(view: DayCloseView): Difference[] {
  return view.products.flatMap((product) =>
    product.shops.flatMap((f, shopIndex) => {
      const gaps = product.gaps.filter((g) => g.shopIndex === shopIndex);
      const difference = view.shops[shopIndex].salesKnown ? f.difference : null;
      return (difference !== null && difference !== 0) || gaps.length > 0 ? [{ product, shopIndex, difference, gaps }] : [];
    }),
  );
}

function DifferenceList({ view }: { view: DayCloseView }) {
  const items = differences(view);
  if (items.length === 0 && view.checks.moneyGaps.length === 0) return null;
  return (
    <>
      <ul className="mt-2 flex flex-col gap-2">
        {view.checks.moneyGaps.map((m) => (
          <li key={`money-${m.shopIndex}`} className="num">
            <span className="font-bold">{view.shops[m.shopIndex].name}</span>: ventas {formatEur(m.revenueCents / 100)} en{" "}
            {formatCount(m.tickets, { one: "tique", other: "tiques" })}; cobros {formatEur(m.paidCents / 100)} en{" "}
            {formatCount(m.paidTickets, { one: "cabecera de tique", other: "cabeceras de tique" })}.
          </li>
        ))}
        {items.slice(0, SHOWN).map(({ product, shopIndex, difference, gaps }) => (
          <li key={`${product.id}-${shopIndex}`}>
            <span className="font-bold">
              {product.name} · {view.shops[shopIndex].name}
            </span>
            {difference !== null && difference !== 0 && <span className="num">: diferencia {signed(difference, product.unit)}</span>}
            {gaps.map((g) => (
              <span key={g.source} className="num block text-sm">
                {SOURCE_TEXT[g.source].record}: {formatQuantity({ amount: g.records, unit: product.unit })}; {SOURCE_TEXT[g.source].ledger}:{" "}
                {formatQuantity({ amount: g.ledger, unit: product.unit })}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {items.length > SHOWN && <p className="num mt-2 text-sm">Y {formatInt(items.length - SHOWN)} más: aparecen marcadas en la tabla.</p>}
    </>
  );
}

/** "Shop 3: no se puede comprobar: sin datos de ventas por producto." */
function Unchecked({ shops, openDay }: { shops: readonly DayCloseShop[]; openDay: boolean }) {
  if (shops.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {shops.map((s) => (
        <li key={s.id}>
          <span className="font-bold">{s.name}</span>: no se puede comprobar: sin datos de ventas por producto{openDay ? " todavía" : ""}.
        </li>
      ))}
    </ul>
  );
}

const SMALL_PRINT = (otherKinds: boolean) =>
  `La merma${otherKinds ? " y los otros movimientos no tienen" : " no tiene"} otro registro con el que comparar. No se ha contado el género de las tiendas.`;

export function Verdict({ view, openDay }: { view: DayCloseView; openDay: boolean }) {
  const { checks, shops } = view;
  const unchecked = shops.filter((s) => s.verdict === "unchecked");
  const balanced = shops.filter((s) => s.verdict === "balanced");
  const closed = shops.filter((s) => s.state === "closed");
  const lines = <span className="num font-bold">{formatCount(checks.rowsChecked, { one: "línea", other: "líneas" })}</span>;

  if (checks.verdict === "unbalanced") {
    return (
      <Notice tone="error" title="El día NO cuadra">
        <p>
          {checks.rowsWithDifference > 0 && (
            <>
              <span className="num">{formatCount(checks.rowsWithDifference, { one: "línea", other: "líneas" })}</span> de{" "}
              <span className="num">{formatInt(checks.rowsChecked)}</span> no coinciden.{" "}
            </>
          )}
          {checks.moneyGaps.length > 0 && "Los cobros no coinciden con las ventas."}
        </p>
        <DifferenceList view={view} />
        <Unchecked shops={unchecked} openDay={openDay} />
      </Notice>
    );
  }

  if (checks.verdict === "unchecked") {
    const nothing = unchecked.length === shops.length;
    return (
      <Notice tone="warn" title={nothing ? "No se puede comprobar: sin datos de ventas por producto" : "No se puede comprobar todo el día"}>
        <Unchecked shops={unchecked} openDay={openDay} />
        {balanced.length > 0 && (
          <p className="mt-2">
            {names(balanced)} {balanced.length === 1 ? "cuadra" : "cuadran"}, según lo registrado ({lines}).
          </p>
        )}
        <DifferenceList view={view} />
      </Notice>
    );
  }

  if (checks.rowsChecked === 0) {
    return (
      <Notice tone="info" title={closed.length === shops.length ? "Tiendas cerradas" : "Sin movimientos este día"}>
        {closed[0]?.closure ? `Festivo: ${closed[0].closure}. ` : ""}No hay ventas, descargas, traspasos ni merma registrados, ni stock anterior.
      </Notice>
    );
  }

  return (
    <Notice tone="success" title="El día cuadra, según lo registrado">
      <p>
        Stock inicial + recibido + entradas − salidas − vendido − merma = stock final, al gramo, en {lines} (producto y tienda). Los tiques, las
        descargas publicadas y los traspasos aprobados coinciden con los movimientos de stock, y los cobros con las ventas.
      </p>
      {closed.length > 0 && <p className="mt-1">{names(closed)}: {closed.length === 1 ? "cerrada" : "cerradas"}.</p>}
      <p className="mt-1 text-sm">{SMALL_PRINT(view.otherKinds.length > 0)}</p>
    </Notice>
  );
}
