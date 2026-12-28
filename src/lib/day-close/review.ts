import { CRATE_WORDS, formatCount, formatEur, formatPercent } from "@/lib/money";
import { formatQuantityNumber, type Unit } from "@/lib/quantity";
import type { DayCloseProduct, DayCloseView, Figures, Source } from "./types";

/**
 * "Por revisar": every exception of the day as one list, worst first, each with its reason
 * in words. Records that do not match come first, then what cannot be checked, negative stock,
 * unpublished crates, high waste, off-list prices and, as one item, what sold out.
 */

export type ReviewKind = "money" | "difference" | "no_detail" | "negative" | "unpublished" | "high_waste" | "off_list" | "sold_out";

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
}

export const SOURCE_TEXT: Record<Source, { record: string; ledger: string }> = {
  sold: { record: "vendido según los tiques", ledger: "según el stock" },
  received: { record: "recibido según las descargas publicadas", ledger: "según el stock" },
  transferIn: { record: "traspasos aprobados que entran", ledger: "según el stock" },
  transferOut: { record: "traspasos aprobados que salen", ledger: "según el stock" },
};

const eur = (cents: number) => formatEur(cents / 100);
const list = new Intl.ListFormat("es-ES", { type: "conjunction" });

type Input = Omit<DayCloseView, "review">;

interface Hit {
  product: DayCloseProduct;
  i: number;
  f: Figures;
}

const hits = (view: Input, pick: (p: DayCloseProduct) => number[]): Hit[] =>
  view.products.flatMap((product) => pick(product).map((i) => ({ product, i, f: product.shops[i] })));

export function reviewItems(view: Input, { openDay }: { openDay: boolean }): ReviewItem[] {
  const shop = (i: number) => view.shops[i].name;
  const item = (kind: ReviewKind, tone: ReviewItem["tone"], h: Hit, reason: string, amount: ReviewItem["amount"]): ReviewItem => ({
    kind,
    tone,
    title: `${h.product.name}, ${shop(h.i)}`,
    reason,
    amount,
    productId: h.product.id,
    shopIndex: h.i,
  });
  const quantity = (h: Hit, amount: number) => ({ unit: h.product.unit, amount });
  const n = (h: Hit, amount: number) => formatQuantityNumber({ amount, unit: h.product.unit });

  const money: ReviewItem[] = view.checks.moneyGaps.map((m) => ({
    kind: "money",
    tone: "error",
    title: `${shop(m.shopIndex)}: los cobros no coinciden con las ventas`,
    reason: `Ventas ${eur(m.revenueCents)} en ${formatCount(m.tickets, { one: "tique", other: "tiques" })}; cobros ${eur(m.paidCents)} en ${m.paidTickets}.`,
    amount: { cents: m.paidCents - m.revenueCents },
    productId: null,
    shopIndex: m.shopIndex,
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
      const reasons = gaps.map((g) => `${SOURCE_TEXT[g.source].record}: ${n(h, g.records)}; ${SOURCE_TEXT[g.source].ledger}: ${n(h, g.ledger)}.`);
      const reason = reasons.length > 0 ? reasons.join(" ") : "Las entradas y salidas registradas no dan el stock final.";
      return item("difference", "error", h, reason.charAt(0).toUpperCase() + reason.slice(1), difference === 0 ? null : quantity(h, difference));
    });

  // A day still running has no missing sales yet.
  const noDetail: ReviewItem[] = view.shops.flatMap((s, i) =>
    s.state === "total" || (s.state === "missing" && !openDay)
      ? [
          {
            kind: "no_detail" as const,
            tone: "warn" as const,
            title: `${s.name}: faltan las ventas por producto`,
            reason:
              s.state === "total"
                ? "La balanza solo ha dado el total. Sin las ventas producto a producto no se sabe qué queda."
                : "No hay ventas registradas ese día. Sin ellas no se sabe qué queda.",
            amount: null,
            productId: null,
            shopIndex: i,
          },
        ]
      : [],
  );

  const negative = hits(view, (p) => p.negative)
    .sort((a, b) => a.f.closing - b.f.closing)
    .map((h) => {
      const had = h.f.opening + h.f.received + h.f.transferIn - h.f.transferOut;
      const gone = h.f.waste > 0 ? `se vendieron ${n(h, h.f.sold)} y se tiraron ${n(h, h.f.waste)}` : `se vendieron ${n(h, h.f.sold)}`;
      const crates = h.product.unpublishedCrates[h.i];
      const why = crates > 0 ? `Hay ${formatCount(crates, CRATE_WORDS)} ${crates === 1 ? "descargada" : "descargadas"} sin publicar.` : "Puede faltar una entrada.";
      const start = had < 0 ? "Ya empezó el día en negativo" : `Había ${n(h, had)}`;
      const what = h.f.sold > 0 || h.f.waste > 0 ? `${start} y ${gone}.` : "Sigue en negativo, sin ventas ese día.";
      return item("negative", "error", h, `${what} ${why}`, quantity(h, h.f.closing));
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
      reason: `${formatCount(u.crates, CRATE_WORDS)} ${u.crates === 1 ? "descargada" : "descargadas"} sin publicar: no cuentan como stock hasta publicar su precio.`,
      amount: null,
      productId: byId.has(u.productId) ? u.productId : null,
      shopIndex: u.shopIndex,
    }));

  const waste = hits(view, (p) => p.highWaste)
    .sort((a, b) => b.f.waste - a.f.waste)
    .map((h) => {
      const share = Math.round((h.f.waste * 100) / (h.f.opening + h.f.received + h.f.transferIn));
      return item("high_waste", "warn", h, `Merma: el ${formatPercent(share)} de lo que había.`, quantity(h, h.f.waste));
    });

  const offList: ReviewItem[] = [...view.offList]
    .sort((a, b) => a.differenceCents - b.differenceCents || a.name.localeCompare(b.name, "es"))
    .map((o) => ({
      kind: "off_list",
      tone: "warn",
      title: `${o.name}, ${shop(o.shopIndex)}`,
      reason: `${formatCount(o.lines, { one: "venta", other: "ventas" })} a ${eur(o.soldPriceCents)}/kg. En la lista, a ${eur(o.listPriceCents)}/kg.`,
      amount: { cents: o.differenceCents },
      productId: o.productId,
      shopIndex: o.shopIndex,
    }));

  const out = view.products.filter((p) => p.soldOut.length > 0).sort((a, b) => b.total.revenueCents - a.total.revenueCents || a.name.localeCompare(b.name, "es"));
  const named = out.slice(0, 3).map((p) => `${p.name} en ${list.format(p.soldOut.map(shop))}`);
  const soldOut: ReviewItem[] =
    out.length === 0
      ? []
      : [
          {
            kind: "sold_out",
            tone: "warn",
            title: formatCount(out.length, { one: "producto agotado en alguna tienda", other: "productos agotados en alguna tienda" }),
            reason: `${named.join("; ")}${out.length > named.length ? ` y ${out.length - named.length} más` : ""}.`,
            amount: null,
            productId: null,
            shopIndex: null,
          },
        ];

  return [...money, ...differences, ...noDetail, ...negative, ...unpublished, ...waste, ...offList, ...soldOut];
}
