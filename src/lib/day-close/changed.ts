import { eur, kg } from "@/lib/admin/figures";
import { shopsObject } from "@/lib/admin/shop-words";
import { formatCount } from "@/lib/money";
import { formatLongDayEs, formatTimeMadrid, madridToday } from "@/lib/time";
import type { DayCloseView } from "./types";

/**
 * "Ha cambiado desde las 20:58": sales that reached the server after the owner had looked at the
 * close, from a till that was offline. What was seen is kept on the owner's device, per day.
 */

export interface SeenShop {
  name: string;
  tickets: number;
  grams: number;
  cents: number;
  /** The shop's total of the day had been typed. */
  typed?: boolean;
}

export interface SeenDay {
  /** ISO time of the figures seen. */
  at: string;
  shops: SeenShop[];
}

/** Before this Madrid time the day is being sold, not closed: what is seen then is not remembered. */
const EVENING_FROM = "20:00";

export function seenOf(view: DayCloseView, now: Date): SeenDay {
  return {
    at: now.toISOString(),
    shops: view.shops.map((s, i) => ({
      name: s.name,
      tickets: view.summary.shops[i].tickets,
      grams: view.products.reduce((acc, p) => acc + p.shops[i].sold, 0),
      cents: view.summary.shops[i].revenueCents,
      ...(s.state === "total" && view.summary.shops[i].moneyKnown ? { typed: true } : {}),
    })),
  };
}

export function isCloseSeen(day: string, at: string): boolean {
  const seen = new Date(at);
  return madridToday(seen) > day || (madridToday(seen) === day && formatTimeMadrid(seen) >= EVENING_FROM);
}

/** null when nothing arrived since. */
export function changeSentence(before: SeenDay | null, now: SeenDay): string | null {
  if (before === null) return null;
  const more = now.shops.flatMap((shop) => {
    const old = before.shops.find((s) => s.name === shop.name);
    return old !== undefined && shop.tickets > old.tickets ? [{ name: shop.name, tickets: shop.tickets - old.tickets, grams: shop.grams - old.grams, cents: shop.cents - old.cents }] : [];
  });
  // A scale's total that had not been typed when he looked.
  const totals = now.shops.filter((shop) => shop.typed && before.shops.some((s) => s.name === shop.name && !s.typed));
  if (more.length === 0 && totals.length === 0) return null;
  const add = (pick: (s: SeenShop) => number) => more.reduce((acc, s) => acc + pick(s), 0);
  const tickets = add((s) => s.tickets);
  const seenDay = madridToday(new Date(before.at));
  const since = `${seenDay === madridToday(new Date(now.at)) ? "" : `el ${formatLongDayEs(seenDay)} a `}las ${formatTimeMadrid(before.at)}`;
  const sales =
    more.length === 0
      ? []
      : [`${tickets === 1 ? "ha llegado" : "han llegado"} ${formatCount(tickets, { one: "venta", other: "ventas" })} de ${shopsObject(more.map((s) => s.name))} (${kg(add((s) => s.grams))} kg, ${eur(add((s) => s.cents))} €)`];
  const typed = totals.map((s) => `ha llegado el total de ${shopsObject([s.name])}, ${eur(s.cents)} €`);
  return `Ha cambiado desde ${since}: ${[...sales, ...typed].join("; ")}.`;
}
