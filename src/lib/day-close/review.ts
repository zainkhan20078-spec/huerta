import { eur, int, kg } from "@/lib/admin/figures";
import { shortShops } from "@/lib/admin/shop-words";
import type { OtherPriceDifference } from "@/lib/closing/types";
import { CRATE_WORDS, formatCount, formatPercent, toCents, UNIT_WORDS } from "@/lib/money";
import type { Unit } from "@/lib/quantity";
import { bookedLater } from "@/lib/shop-day";
import type { DayCloseProduct, DayCloseShop, DayCloseView, Figures, Source } from "./types";

/**
 * "Por revisar": every exception of the day as one list, worst first, each with its reason
 * in words. Records that do not match come first, then what cannot be checked, negative stock,
 * unpublished crates, high waste, off-list prices and, as one item, what sold out. Last, the
 * closing days nobody has set: without them a day off reads as a day without data.
 */

export type ReviewKind = "money" | "hidden_short" | "typed_figure" | "difference" | "no_detail" | "odd_count" | "negative" | "unpublished" | "high_waste" | "off_list" | "sold_out" | "closing_days";

/** The screen where it is put right, when there is one. */
export type ReviewTarget = "unloading" | "buying" | "closing_days";

export interface ReviewItem {
  kind: ReviewKind;
  /** "error": the records contradict each other or stock below zero; "warn": needs a look. */
  tone: "error" | "warn";
  title: string;
  reason: string;
  /** The figure that goes with it: a quantity or money, signed. */
  amount: { unit: Unit; amount: number } | { cents: number } | null;
  productId: string | null;
  shopIndex: number | null;
  goesTo: ReviewTarget | null;
}

const TICKET_WORDS = { one: "ticket", other: "tickets" } as const;

export const SOURCE_TEXT: Record<Source, { record: string; ledger: string }> = {
  sold: { record: "vendido según los tickets", ledger: "según el stock" },
  received: { record: "recibido según las descargas publicadas", ledger: "según el stock" },
  transferIn: { record: "traspasos aprobados que entran", ledger: "según el stock" },
  transferOut: { record: "traspasos aprobados que salen", ledger: "según el stock" },
};

type Input = Omit<DayCloseView, "review">;

/** A day's line is rounded ticket by ticket: this near to what a price comes to, it is that price. */
const nearly = (cents: number, price: number) => Math.abs(cents - price) <= Math.max(2, price / 100);

/**
 * A line of a shop's own scale away from the published price. Where a price of the days before explains its money,
 * the scale still had that one.
 */
export function scaleLineReason({ grams, units, amount, list_amount, old_prices }: OtherPriceDifference): string {
  const [cents, list] = [toCents(amount), toCents(list_amount)];
  const money = (c: number) => `${eur(c)}\u00a0€`;
  const what = `${units === null ? `${kg(grams ?? 0)}\u00a0kg` : formatCount(units, SENTENCE_UNITS)} por ${money(cents)}`;
  const before = old_prices ?? [];
  const off = (price: number) => Math.abs(cents - toCents(price));
  const whole = before.filter((o) => nearly(cents, toCents(o.amount)) && off(o.amount) < Math.abs(cents - list)).sort((a, b) => off(a.amount) - off(b.amount))[0];
  // Between that price and today's: some of it was still sold at the old one.
  const part = before.find((o) => (toCents(o.amount) - cents) * (list - cents) < 0);
  const old = whole ?? part;
  if (!old) return `${what}. Al precio publicado serían ${money(list)}.`;
  // The same price is listed with and without its offer, where the offers switch changed. Goods by unit say which,
  // unless both come to the same money.
  const twin = before.some((o) => o !== old && o.price === old.price && toCents(o.amount) === toCents(old.amount));
  const offer = units === null || twin ? "" : old.offer_units !== null && old.offer_price !== null ? ` con la oferta ${old.offer_units} por ${eur(toCents(old.offer_price))}` : " sin oferta";
  const price = `${eur(toCents(old.price))}\u00a0€${units === null ? "/kg" : " la unidad"}${offer}`;
  return `${whole ? "Se vendió" : "Una parte pudo venderse"} al precio de antes, ${price}: ${what}. Al publicado serían ${money(list)}.`;
}

const SENTENCE_UNITS = { one: "unidad", other: "unidades" } as const;

/** A quantity as its product is counted: kilos, or whole units. */
const said = (unit: Unit, amount: number) => (unit === "unit" ? int(amount) : kg(amount));

interface Hit {
  product: DayCloseProduct;
  i: number;
  f: Figures;
}

const hits = (view: Input, pick: (p: DayCloseProduct) => number[]): Hit[] =>
  view.products.flatMap((product) => pick(product).map((i) => ({ product, i, f: product.shops[i] })));

/** Sales at another price than the list's: "5 ventas a 1,59 €/kg. En la lista, a 1,79." */
export function offListReason({ lines, soldPriceCents, listPriceCents }: { lines: number; soldPriceCents: number; listPriceCents: number }): string {
  return `${formatCount(lines, { one: "venta", other: "ventas" })} a ${eur(soldPriceCents)} €/kg. En la lista, a ${eur(listPriceCents)}.`;
}

/**
 * Why a shop without sales needs a look; null when it does not: its total is there, it sells on its
 * scale and nothing is owed yet, or Huerta was not there that day. A shop with its till on that has
 * not sold yet today is "not_yet", not missing.
 */
function whyNoSales({ record, state, partDay, typesTotals }: DayCloseShop, openDay: boolean): string | null {
  if (record.first_record === null || record.day < record.first_record) return null;
  if (state === "total") {
    return record.revenue === null && !bookedLater(record) ? "El total apuntado incluía otro día, que se cambió después: apúntalo otra vez." : null;
  }
  if (state !== "missing") return null;
  if (partDay) return "La caja estuvo apagada parte del día: lo vendido entonces no está apuntado. Sin ello no se sabe qué queda.";
  if (record.sells_on === "scale") return typesTotals && !openDay ? "No se apuntó el total de la balanza." : null;
  return "No hay ningún ticket ese día.";
}

export function reviewItems(view: Input): ReviewItem[] {
  const shop = (i: number) => view.shops[i].name;
  const item = (kind: ReviewKind, tone: ReviewItem["tone"], h: Hit, reason: string, amount: ReviewItem["amount"], goesTo: ReviewTarget | null = null): ReviewItem => ({
    kind,
    tone,
    title: `${h.product.name}, ${shop(h.i)}`,
    reason,
    amount,
    productId: h.product.id,
    shopIndex: h.i,
    goesTo,
  });
  const quantity = (h: Hit, amount: number) => ({ unit: h.product.unit, amount });

  const money: ReviewItem[] = view.checks.moneyGaps.map((m) => ({
    kind: "money",
    tone: "error",
    title: `${shop(m.shopIndex)}: los cobros no coinciden con las ventas`,
    reason: `Ventas ${eur(m.revenueCents)} € en ${formatCount(m.tickets, TICKET_WORDS)}; cobros ${eur(m.paidCents)} € en ${m.paidTickets}.`,
    amount: { cents: m.paidCents - m.revenueCents },
    productId: null,
    shopIndex: m.shopIndex,
    goesTo: null,
  }));

  const differences = view.products
    .flatMap((product) =>
      product.shops.flatMap((f, i) => {
        const gaps = product.gaps.filter((g) => g.shopIndex === i);
        const difference = view.shops[i].salesKnown ? f.difference : 0;
        return difference !== 0 || gaps.length > 0 ? [{ h: { product, i, f }, gaps, difference }] : [];
      }),
    )
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference))
    .map(({ h, gaps, difference }) => {
      const reasons = gaps.map((g) => `${SOURCE_TEXT[g.source].record}: ${said(h.product.unit, g.records)}; ${SOURCE_TEXT[g.source].ledger}: ${said(h.product.unit, g.ledger)}.`);
      const reason = reasons.length > 0 ? reasons.join(" ") : "Las entradas y salidas registradas no dan el stock final.";
      return item("difference", "error", h, reason.charAt(0).toUpperCase() + reason.slice(1), difference === 0 ? null : quantity(h, difference));
    });

  const noDetail: ReviewItem[] = view.shops.flatMap((s, i) => {
    const reason = whyNoSales(s, view.openDay);
    return reason === null ? [] : [{ kind: "no_detail" as const, tone: "warn" as const, title: `${s.name}: sin datos de ventas`, reason, amount: null, productId: null, shopIndex: i, goesTo: null }];
  });

  const negative = hits(view, (p) => p.negative)
    .sort((a, b) => a.f.closing - b.f.closing)
    .map((h) => {
      const had = h.f.opening + h.f.received + h.f.transferIn - h.f.transferOut;
      const q = (amount: number) => said(h.product.unit, amount);
      // Everything else that moved the figure: without it the sentence does not give the result shown beside it.
      const counted = h.f.other.count ?? 0;
      const adjusted = Object.entries(h.f.other).reduce((sum, [kind, amount]) => (kind === "count" ? sum : sum + amount), 0);
      const moved = [
        ...(h.f.sold > 0 ? [`se vendieron ${q(h.f.sold)}`] : []),
        ...(h.f.waste > 0 ? [`se tiraron ${q(h.f.waste)}`] : []),
        ...(counted === 0 ? [] : [`el recuento ${counted < 0 ? "quitó" : "añadió"} ${q(Math.abs(counted))}`]),
        ...(adjusted === 0 ? [] : [`otros ajustes ${adjusted < 0 ? "quitaron" : "añadieron"} ${q(Math.abs(adjusted))}`]),
      ];
      const list = moved.length > 1 ? `${moved.slice(0, -1).join(", ")} y ${moved.at(-1)}` : moved.at(0);
      const crates = h.product.unpublishedCrates[h.i];
      // A delivery is missing where more went out than there was; where only a count or an adjustment took it below zero, that is what to look at.
      const short = had < 0 || h.f.sold + h.f.waste > had || counted + adjusted >= 0;
      const why =
        crates > 0
          ? `Hay ${formatCount(crates, CRATE_WORDS)} ${crates === 1 ? "descargada" : "descargadas"} sin publicar.`
          : short
            ? "Puede faltar una entrada."
            : counted < 0
              ? "Comprueba el recuento."
              : "Comprueba los ajustes.";
      const start = had < 0 ? "Ya empezó el día en negativo" : `Había ${q(had)}`;
      const what = list === undefined ? "Sigue en negativo, sin ventas ese día." : `${start}${moved.length > 1 ? ", " : " y "}${list}.`;
      return item("negative", "error", h, `${what} ${why}`, quantity(h, h.f.closing), crates > 0 ? "unloading" : null);
    });

  const negativeKeys = new Set(hits(view, (p) => p.negative).map((h) => `${h.product.id}:${h.i}`));
  const byId = new Map(view.products.map((p) => [p.id, p]));
  const unpublished: ReviewItem[] = view.unpublished
    .filter((u) => !negativeKeys.has(`${u.productId}:${u.shopIndex}`))
    .sort((a, b) => b.crates - a.crates || a.name.localeCompare(b.name, "es"))
    .map((u) => ({
      kind: "unpublished",
      tone: "warn",
      title: `${u.name}, ${shop(u.shopIndex)}`,
      reason: `${formatCount(u.crates, CRATE_WORDS)} ${u.crates === 1 ? "descargada" : "descargadas"} sin publicar. No ${u.crates === 1 ? "cuenta" : "cuentan"} como stock hasta publicar su precio.`,
      amount: null,
      productId: byId.has(u.productId) ? u.productId : null,
      shopIndex: u.shopIndex,
      goesTo: "unloading",
    }));

  const waste = hits(view, (p) => p.highWaste)
    .sort((a, b) => b.f.waste - a.f.waste)
    .map((h) => {
      // A share only of something there, and never more than all of it.
      const had = h.f.opening + h.f.received + h.f.transferIn;
      const reason =
        had <= 0
          ? "Merma sin stock registrado."
          : h.f.waste > had
            ? "Merma mayor que el stock registrado."
            : `Merma: el ${formatPercent(Math.round((h.f.waste * 100) / had))} de lo que había.`;
      return item("high_waste", "warn", h, reason, quantity(h, h.f.waste));
    });

  const offList: ReviewItem[] = [
    ...view.offList.map((o) => ({ ...o, reason: offListReason(o) })),
    ...(view.scaleOffList ?? []).map((d) => ({ shopIndex: d.shopIndex, productId: d.product_id, name: d.name, differenceCents: toCents(d.difference), reason: scaleLineReason(d) })),
  ]
    .sort((a, b) => a.differenceCents - b.differenceCents || a.name.localeCompare(b.name, "es"))
    .map((o) => ({
      kind: "off_list",
      tone: "warn",
      title: `${o.name}, ${shop(o.shopIndex)}`,
      reason: o.reason,
      amount: { cents: o.differenceCents },
      productId: o.productId,
      shopIndex: o.shopIndex,
      goesTo: null,
    }));

  const out = view.products.filter((p) => p.soldOut.length > 0).sort((a, b) => b.total.revenueCents - a.total.revenueCents || a.name.localeCompare(b.name, "es"));
  const named = out.slice(0, 3).map((p) => `${p.name} en ${shortShops(p.soldOut.map(shop))}`);
  const soldOut: ReviewItem[] =
    out.length === 0
      ? []
      : [
          {
            kind: "sold_out",
            tone: "warn",
            title: formatCount(out.length, { one: "producto agotado en alguna tienda", other: "productos agotados en alguna tienda" }),
            reason: `${named.join(", ")}${out.length > named.length ? ` y ${out.length - named.length} más` : ""}.`,
            amount: null,
            productId: null,
            shopIndex: null,
            goesTo: "buying",
          },
        ];

  const closingDays: ReviewItem[] = view.closingDaysUnset
    ? [
        {
          kind: "closing_days",
          tone: "warn",
          title: "Di qué días cierra cada tienda",
          reason: "Sin eso, un día de descanso se lee como un día sin datos de ventas.",
          amount: null,
          productId: null,
          shopIndex: null,
          goesTo: "closing_days",
        },
      ]
    : [];

  const offUnits: ReviewItem[] = (view.unitDifferences ?? []).map((d) => ({
    kind: "off_list",
    tone: "warn",
    title: `${d.name}, ${shop(d.shopIndex)}`,
    reason: `${formatCount(d.units, UNIT_WORDS)} por ${eur(d.amountCents)} €. Con el precio de entonces, ${eur(d.listCents)} €.`,
    amount: { cents: d.amountCents - d.listCents },
    productId: d.productId,
    shopIndex: d.shopIndex,
    goesTo: null,
  }));

  return [...money, ...differences, ...noDetail, ...negative, ...unpublished, ...waste, ...offList, ...offUnits, ...soldOut, ...closingDays];
}
