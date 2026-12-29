import type { TillEventPayload } from "@/lib/closing/events";
import type { ChangedPrice } from "@/lib/closing/types";
import { scaleOffer, type ScaleOffer } from "@/lib/offer-text";
import { formatCount, toCents } from "@/lib/money";
import { byShelfCode } from "@/lib/names";
import { madridParts } from "@/lib/time";
import type { Entry } from "@/lib/offline/outbox";
import { z } from "zod";

/**
 * "Precios nuevos": what a shop still has to key into its own scales, as the tablet shows it. Pure.
 *
 * Which prices are on the list is the database's answer (rpc till_snapshot). Here: what of it this tablet
 * has already said it keyed in, what was ticked, what changed under somebody's eyes, and what to send.
 */

/** From this hour until the evening's day is over (06:00), the tablet is for closing: it does not open on the list. */
const CLOSING_FROM_HOUR = 20;

/** Whether the tablet of a shop on its own scale opens on "Precios nuevos": prices wait, and it is not closing time. */
export function opensOnPrices(waiting: number, now: Date): boolean {
  const { hour } = madridParts(now);
  return waiting > 0 && hour >= 6 && hour < CLOSING_FROM_HOUR;
}

/** The row on every other screen of that tablet; null when nothing waits. */
export function pricesWaitingWords(waiting: number): string | null {
  return waiting === 0 ? null : formatCount(waiting, { one: "precio nuevo para la balanza", other: "precios nuevos para la balanza" });
}

export type ShownPrice = TillEventPayload<"prices_set">["prices"][number];
type Priced = Pick<ChangedPrice, "price_per_kg" | "unit_price" | "offer_units" | "offer_price">;

/** One price, offer included, as one string: a tick belongs to it. */
export function priceKey(p: Partial<Priced>): string {
  return [p.price_per_kg, p.unit_price, p.offer_units, p.offer_price].map((v) => v ?? "").join("|");
}

export const priceNow = (row: ChangedPrice): string => priceKey(row);
const priceBefore = (row: ChangedPrice): string =>
  priceKey({ price_per_kg: row.old_price_per_kg, unit_price: row.old_unit_price, offer_units: row.old_offer_units, offer_price: row.old_offer_price });

/** There is no price the shop said before: new to it, or never compared. */
export const noPriceBefore = (row: ChangedPrice): boolean => row.old_price_per_kg === null && row.old_unit_price === null;
/** It changed and is the confirmed one again: the scale may have the one in between. */
export const cameBack = (row: ChangedPrice): boolean => !noPriceBefore(row) && priceNow(row) === priceBefore(row);

/** The price exactly as shown, as the entry carries it. */
export function shownPrice(row: ChangedPrice): ShownPrice {
  return {
    product_id: row.product_id,
    ...(row.price_per_kg === null ? {} : { price_per_kg: row.price_per_kg }),
    ...(row.unit_price === null ? {} : { unit_price: row.unit_price }),
    ...(row.offer_units === null || row.offer_price === null ? {} : { offer_units: row.offer_units, offer_price: row.offer_price }),
  };
}

/** A clock a little off: a price published this shortly after the tap still counts as the one tapped. */
const SKEW_MS = 2 * 60_000;

/**
 * The rows that are still to be keyed in: without those an entry of this tablet holds, on its way or
 * arrived, with exactly this price and made after it was published. A refused or undone entry hides nothing.
 */
export function waitingRows(list: readonly ChangedPrice[], entries: readonly Entry[], wrongBy = 0): ChangedPrice[] {
  const said = new Map<string, number>();
  for (const { state, event } of entries) {
    if (event.kind !== "prices_set" || (state !== "held" && state !== "pending" && state !== "delivered")) continue;
    const at = Date.parse(event.occurred_at) + wrongBy + SKEW_MS;
    for (const price of event.payload.prices) {
      const key = `${price.product_id}|${priceKey(price)}`;
      said.set(key, Math.max(at, said.get(key) ?? 0));
    }
  }
  return list
    .filter((row) => {
      const until = said.get(`${row.product_id}|${priceNow(row)}`);
      return until === undefined || (row.changed_at !== null && Date.parse(row.changed_at) > until);
    })
    .sort(byShelfCode);
}

const RowSchema = z.custom<ChangedPrice>((value) => typeof value === "object" && value !== null && "product_id" in value && "since" in value);

/** What the tablet keeps of the list between visits (useDraft, step "prices", of no day). */
export const PriceDraftSchema = z.object({
  /** By product: the price first shown on the screen since it was last ticked or confirmed. */
  seen: z.record(z.string(), z.object({ key: z.string(), main: z.number().nullable() })),
  /** By product: the price that was ticked. */
  ticks: z.record(z.string(), z.string()),
  /** The server's list as last received, for when it cannot be read. */
  list: z.array(RowSchema),
  /** The last list that had something to key in, and when this tablet said it was in. */
  last: z.object({ rows: z.array(RowSchema), at: z.string(), mine: z.string().nullable() }).nullable(),
});
export type PriceDraft = z.infer<typeof PriceDraftSchema>;

export const EMPTY_DRAFT: PriceDraft = { seen: {}, ticks: {}, list: [], last: null };

const mainPrice = (row: ChangedPrice): number | null => row.price_per_kg ?? row.unit_price;
const seenOf = (row: ChangedPrice) => ({ key: priceNow(row), main: mainPrice(row) });

export const isTicked = (draft: PriceDraft, row: ChangedPrice): boolean => draft.ticks[row.product_id] === priceNow(row);
/** The price it had on this screen before, if it is another one now and nobody has ticked this one. */
export function changedFrom(draft: PriceDraft, row: ChangedPrice): PriceDraft["seen"][string] | null {
  const seen = draft.seen[row.product_id];
  return seen !== undefined && seen.key !== priceNow(row) && !isTicked(draft, row) ? seen : null;
}

export function toggleTick(draft: PriceDraft, row: ChangedPrice): PriceDraft {
  const ticks = { ...draft.ticks };
  if (isTicked(draft, row)) delete ticks[row.product_id];
  else ticks[row.product_id] = priceNow(row);
  return { ...draft, ticks, seen: { ...draft.seen, [row.product_id]: seenOf(row) } };
}

/**
 * The draft after the list has been on screen. A tick goes with its price; what left the server's list is
 * forgotten (not what an entry only hides: undone, it comes back as it was).
 * `list`: the server's; `waiting`: what of it is on screen; `now`: the shop's time.
 */
export function seenOnScreen(draft: PriceDraft, list: readonly ChangedPrice[], waiting: readonly ChangedPrice[], now: string): PriceDraft {
  const ticks: PriceDraft["ticks"] = {};
  const seen: PriceDraft["seen"] = {};
  for (const row of list) {
    const id = row.product_id;
    if (draft.ticks[id] === priceNow(row)) ticks[id] = draft.ticks[id];
    if (draft.seen[id] !== undefined) seen[id] = draft.seen[id];
  }
  for (const row of waiting) seen[row.product_id] ??= seenOf(row);
  const rows = [...waiting];
  const same = draft.last !== null && draft.last.mine === null && JSON.stringify(draft.last.rows) === JSON.stringify(rows);
  const last = rows.length === 0 || same ? draft.last : { rows, at: now, mine: null };
  const next = { seen, ticks, list: [...list], last };
  return JSON.stringify(next) === JSON.stringify(draft) ? draft : next;
}

/** After "Ya están puestos": these rows are the grey ones, and what stood before is no longer news. */
export function confirmed(draft: PriceDraft, rows: readonly ChangedPrice[], at: string): PriceDraft {
  const seen = { ...draft.seen };
  for (const row of rows) seen[row.product_id] = seenOf(row);
  return { ...draft, seen, last: { rows: [...rows], at, mine: at } };
}

export type Settled = { rows: readonly ChangedPrice[]; at: string; mine: boolean } | { rows: readonly ChangedPrice[]; at: string | null; mine: false };

/**
 * With nothing to key in: what stays on screen in grey, and when it was confirmed (null = never).
 * `mine`: these rows were confirmed here just so. A list that only went away is not shown as confirmed.
 */
export function settled(draft: PriceDraft, confirmedAt: string | null): Settled {
  const { last } = draft;
  const server = confirmedAt === null ? null : Date.parse(confirmedAt);
  if (last === null) return { rows: [], at: confirmedAt, mine: false };
  if (last.mine !== null && (server === null || server <= Date.parse(last.mine) + SKEW_MS)) return { rows: last.rows, at: last.mine, mine: true };
  return { rows: server !== null && server >= Date.parse(last.at) - SKEW_MS ? last.rows : [], at: confirmedAt, mine: false };
}

export interface OpenedRow {
  row: ChangedPrice;
  /** It came while the list was open: at the end, so that nothing moves under the finger. */
  added: boolean;
}

/** `opened`: the products in the order they had when the list was opened; null = not opened with any. */
export function inOpenedOrder(rows: readonly ChangedPrice[], opened: readonly string[] | null): OpenedRow[] {
  if (opened === null) return rows.map((row) => ({ row, added: false }));
  const byId = new Map(rows.map((row) => [row.product_id, row]));
  const known = new Set(opened);
  return [
    ...opened.flatMap((id) => {
      const row = byId.get(id);
      return row ? [{ row, added: false }] : [];
    }),
    ...rows.filter((row) => !known.has(row.product_id)).map((row) => ({ row, added: true })),
  ];
}

/** What "Ya están puestos" asks first; null = nothing to ask. */
export type Doubt =
  | { kind: "unticked"; rows: readonly ChangedPrice[] }
  | { kind: "moved"; changed: readonly ChangedPrice[]; added: readonly ChangedPrice[]; back: readonly ChangedPrice[] };

export function doubtBefore(shown: readonly OpenedRow[], draft: PriceDraft): Doubt | null {
  const open = shown.filter(({ row }) => !isTicked(draft, row));
  if (open.length === 0) return null;
  if (open.length < shown.length) return { kind: "unticked", rows: open.map((o) => o.row) };
  const added = open.filter((o) => o.added).map((o) => o.row);
  const back = open.filter((o) => !o.added && cameBack(o.row)).map((o) => o.row);
  const changed = open.filter((o) => !o.added && !cameBack(o.row) && changedFrom(draft, o.row) !== null).map((o) => o.row);
  return added.length + changed.length + back.length === 0 ? null : { kind: "moved", changed, added, back };
}

export interface PriceView {
  unit: "kg" | "ud";
  price: number;
  /** null: nobody said one before. */
  before: number | null;
  /** false: only the offer moved, and the price is not to be keyed in. */
  key: boolean;
  offer:
    | null
    /** Key it in: per unit from so many units. `isNew`: the shop had another or none. */
    | { kind: "set"; offer: ScaleOffer; isNew: boolean; key: boolean }
    /** The offer's price is under a cent a unit. */
    | { kind: "impossible" }
    | { kind: "ended"; units: number; perCents: number };
}

/** What a row shows: what is to be keyed in, and what stays as it is. */
export function viewOf(row: ChangedPrice): PriceView {
  const price = mainPrice(row) ?? 0;
  const before = row.old_price_per_kg ?? row.old_unit_price;
  const offerSame = row.offer_units === row.old_offer_units && row.offer_price === row.old_offer_price;
  const priceSame = before !== null && toCents(before) === toCents(price);
  const key = !priceSame || offerSame;
  let offer: PriceView["offer"] = null;
  if (row.offer_units !== null && row.offer_price !== null) {
    const set = scaleOffer(row.offer_units, row.offer_price);
    offer = set === null ? { kind: "impossible" } : { kind: "set", offer: set, isNew: !offerSame, key: !offerSame || cameBack(row) };
  } else if (row.old_offer_units !== null && row.old_offer_price !== null) {
    offer = { kind: "ended", units: row.old_offer_units, perCents: Math.floor(toCents(row.old_offer_price) / row.old_offer_units) };
  }
  return { unit: row.price_per_kg === null ? "ud" : "kg", price, before, key, offer };
}

/** A shop for the owner's lists, as far as grouping needs it. */
export interface ShopList {
  shop_id: number;
  confirmed_at: string | null;
  prices: readonly ChangedPrice[];
  unchecked: number;
  overdue: boolean;
}

/**
 * Shops whose line and list would read the same, together: "Tiendas 1 y 3". Instants count to the minute,
 * as they are shown.
 */
export function sameLists<S extends ShopList>(shops: readonly S[]): S[][] {
  const minute = (at: string | null) => (at === null ? null : Math.floor(Date.parse(at) / 60_000));
  const groups = new Map<string, S[]>();
  for (const shop of shops) {
    const key = JSON.stringify([
      minute(shop.confirmed_at),
      shop.unchecked,
      shop.overdue,
      shop.prices.map((p) => [p.product_id, p.code, priceNow(p), priceBefore(p), minute(p.since)]),
    ]);
    groups.set(key, [...(groups.get(key) ?? []), shop]);
  }
  return [...groups.values()];
}
