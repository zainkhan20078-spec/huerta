import { alignColumns, fmtEur, fmtInt, fmtIsoDate, fmtKg, styleKit, type StyleKit } from "@/lib/bot/format";
import { oddCountWords } from "@/lib/closing/count-words";
import { typedSentence } from "@/lib/closing/typed-figures";
import { closedAtText, missingList } from "@/lib/closing/words";
import { shortDay } from "@/lib/closing/closing-day";
import type { BotLocale } from "@/lib/env";
import { shopDayLine } from "@/lib/shop-day";
import { WEEKDAY_NAMES_EN, WEEKDAY_NAMES_ES, formatTimeMadrid, weekdayOf } from "@/lib/time";
import type { FormatOptions } from "./nightly-format";
import type { Night, NightShop } from "./night";
import { changes, type Told, type ToldShop } from "./told";

/**
 * The first lines of the night message, the short message of a shop that closes after it, and what the 04:30 message
 * adds. In Spanish (default) or English. What nobody knows is "s/d", never a zero, and a sum names its shops.
 */

const MISSING_EN = { counts: "the shelf count", scale_sales: "the scale's total", cash_count: "the cash count" } as const;

interface NightWords {
  unknown: string;
  noSales: string;
  total: (names: string | null) => string;
  fits: string;
  short: (eur: string) => string;
  over: (eur: string) => string;
  noBizum: string;
  unchecked: string;
  uncounted: string;
  open: string;
  shut: string;
  noDetail: (shop: string) => string;
  span: (shop: string, line: string) => string;
  look: string;
  odd: (shop: string, amount: string, product: string) => string;
  hidden: (at: string, eur: string) => string;
  waste: string;
  missing: (shop: string, steps: string) => string;
  silent: (weekday: string) => string;
  closedNow: (shop: string, at: string) => string;
  sales: (money: string) => string;
  counted: (n: string, of: string) => string;
  lastNight: string;
  now: string;
  hasClosed: string;
}

const WORDS: Record<BotLocale, NightWords> = {
  es: {
    unknown: "s/d",
    noSales: "sin datos de ventas",
    total: (names) => (names === null ? "Total" : `Total ${names}`),
    fits: "el dinero cuadra",
    short: (e) => `faltan ${e}`,
    over: (e) => `sobran ${e}`,
    noBizum: "falta el Bizum",
    unchecked: "sin comprobar",
    uncounted: "sin contar",
    open: "sin cerrar",
    shut: "cerrada",
    noDetail: (shop) => `${shop}: sin datos de ventas por producto.`,
    span: (shop, line) => `${shop}: ${line}.`,
    look: "Para mirar",
    odd: (shop, amount, product) => `${shop}, ${product}: ${amount} de merma, sin confirmar. Se puede anular en Cierre.`,
    hidden: (at, e) => `a las ${at} faltaban ${e}, y ahora no sale. Está en Cierre.`,
    waste: "Merma",
    missing: (shop, steps) => `Falta en ${shop}: ${steps}.`,
    silent: (weekday) => `Hoy ninguna tienda ha apuntado nada. Si los ${weekday} cerráis, dilo en Funciones, «Días de cierre semanal».`,
    closedNow: (shop, at) => `${shop} ha cerrado ${at}`,
    sales: (money) => `Ventas ${money}`,
    counted: (n, of) => `Contados ${n} de ${of}.`,
    lastNight: "De anoche",
    now: "ahora",
    hasClosed: "ya ha cerrado",
  },
  en: {
    unknown: "n/a",
    noSales: "sales unknown",
    total: (names) => (names === null ? "Total" : `Total ${names}`),
    fits: "adds up",
    short: (e) => `${e} short`,
    over: (e) => `${e} over`,
    noBizum: "Bizum missing",
    unchecked: "not checked",
    uncounted: "not counted",
    open: "not closed",
    shut: "shut",
    noDetail: (shop) => `${shop}: no sales by product.`,
    span: (shop, line) => `${shop}: ${line}.`,
    look: "To look at",
    odd: (shop, amount, product) => `${shop}, ${product}: ${amount} of waste, not confirmed. It can be taken back in Cierre.`,
    hidden: (at, e) => `${e} short at ${at}, and it no longer shows. See Cierre.`,
    waste: "Spoilage",
    missing: (shop, steps) => `Missing in ${shop}: ${steps}.`,
    silent: (weekday) => `No shop recorded anything today. If you close on ${weekday}s, say so in Funciones, "Días de cierre semanal".`,
    closedNow: (shop, at) => `${shop} closed ${at}`,
    sales: (money) => `Sales ${money}`,
    counted: (n, of) => `Counted ${n} of ${of}.`,
    lastNight: "From last night",
    now: "now",
    hasClosed: "has closed",
  },
};

const plural = (weekday: string) => (weekday.endsWith("s") ? weekday : `${weekday}s`);

function moneyText(cents: number | null, locale: BotLocale): string {
  return cents === null ? WORDS[locale].unknown : fmtEur(cents / 100, locale);
}

/** "el dinero cuadra, −0,35", "faltan 7,40 €"; null where the drawer is not counted. */
function cashText(cash: ToldShop["cash"], locale: BotLocale): string | null {
  const L = WORDS[locale];
  if (cash === null) return null;
  const amount = Math.abs(cash.difference ?? 0) / 100;
  switch (cash.status) {
    case "none":
      return L.uncounted;
    case "no_bizum":
      return L.noBizum;
    case "unknown":
      return L.unchecked;
    case "short":
      return L.short(fmtEur(amount, locale));
    case "over":
      return L.over(fmtEur(amount, locale));
    case "ok":
      return cash.difference ? `${L.fits}, ${cash.difference < 0 ? "−" : "+"}${fmtEur(amount, locale).replace(/[\s€]/g, "")}` : L.fits;
  }
}

function stateText(s: NightShop, locale: BotLocale): string {
  const L = WORDS[locale];
  if (s.shut) return L.shut;
  const cash = cashText(s.told.cash, locale);
  if (!s.open) return cash ?? "";
  return cash === null || s.told.cash?.status === "none" ? L.open : `${cash}, ${L.open}`;
}

/** "1,200 kg y 2 uds": what a shop threw away, kilos and units apart. null = nothing. */
function wasteText({ waste, wasteUnits = 0 }: ToldShop, locale: BotLocale): string | null {
  const parts = [...(waste > 0 ? [fmtKg(waste, locale)] : []), ...(wasteUnits > 0 ? [`${fmtInt(wasteUnits, locale)} ${locale === "es" ? (wasteUnits === 1 ? "ud" : "uds") : wasteUnits === 1 ? "unit" : "units"}`] : [])];
  return parts.length === 0 ? null : new Intl.ListFormat(locale, { type: "conjunction" }).format(parts);
}

/** "1 y 2" of three shops; null when it is all of them. */
function namesOf(shops: readonly NightShop[], all: number, locale: BotLocale): string | null {
  if (shops.length === all) return null;
  const numbers = shops.map((s) => /^(?:Tienda|Shop) (\d+)$/.exec(s.name)?.[1] ?? s.name);
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(numbers);
}

const amountOf = (d: NightShop["doubtful"][number], locale: BotLocale) => (d.grams !== null ? fmtKg(d.grams, locale) : `${fmtInt(d.units ?? 0, locale)} ${locale === "es" ? "unidades" : "units"}`);

/** "Tienda 2, Tomate Daniela: han contado 0 y debía haber 40 kg. Sin confirmar." */
const oddLines = (s: NightShop, locale: BotLocale): string[] =>
  s.oddCounts.map((c) => `${s.name}, ${c.product}: ${oddCountWords(c, locale)}${c.asked ? "" : locale === "es" ? " Sin confirmar." : " Not confirmed."}`);

const hiddenText = ({ hidden }: NightShop, locale: BotLocale): string | null => (hidden === null ? null : WORDS[locale].hidden(formatTimeMadrid(hidden.at), fmtEur(Math.abs(hidden.cents) / 100, locale)));

/** Above the products: every shop with its money and its drawer, the sum, and what needs a look. */
export function nightHead(night: Night, { locale, style }: FormatOptions): string[] {
  const k = styleKit(style);
  const L = WORDS[locale];
  if (night.silent) return [k.text(L.silent(locale === "es" ? plural(WEEKDAY_NAMES_ES[weekdayOf(night.date)]) : WEEKDAY_NAMES_EN[weekdayOf(night.date)]))];

  const rows = night.shops.map((s) => [s.name, s.shut ? "" : moneyText(s.told.money, locale), stateText(s, locale)]);
  const trading = night.shops.filter((s) => !s.shut);
  const known = trading.filter((s) => s.told.money !== null);
  if (known.length > 0 && night.shops.length > 1) rows.push([L.total(namesOf(known, trading.length, locale)), fmtEur(known.reduce((sum, s) => sum + (s.told.money ?? 0), 0) / 100, locale), ""]);
  const parts = [k.mono(alignColumns(rows, ["left", "right", "left"]).map((line) => line.trimEnd()))];

  const notes = trading.flatMap((s) => {
    if (s.told.money === null || s.day === undefined || s.day.state !== "total") return [];
    const spans = s.day.covers_from !== null && s.day.covers_from < s.day.day && locale === "es" ? shopDayLine(s.day, true, null) : null;
    return [k.text(spans === null ? L.noDetail(s.name) : L.span(s.name, spans))];
  });
  if (notes.length > 0) parts.push(notes.join("\n"));

  const waste = trading.flatMap((s) => {
    const amount = wasteText(s.told, locale);
    return amount === null ? [] : [`${s.name}, ${amount}.`];
  });
  const look = [
    ...trading.flatMap((s) => (s.hidden === null ? [] : [`${s.name}: ${hiddenText(s, locale)}`])),
    ...trading.flatMap((s) => (s.typed === null ? [] : [`${s.name}. ${typedSentence(s.typed, locale)}`])),
    ...trading.flatMap((s) => oddLines(s, locale)),
    ...trading.flatMap((s) => s.doubtful.map((d) => L.odd(s.name, amountOf(d, locale), d.product))),
    ...(waste.length > 0 ? [`${L.waste}: ${waste.join(" ")}`] : []),
    ...trading.filter((s) => s.missing.length > 0).map((s) => L.missing(s.name, locale === "es" ? missingList(s.missing) : s.missing.map((id) => MISSING_EN[id]).join(", "))),
  ];
  if (look.length > 0) parts.push([k.bold(L.look), ...look.map((line) => k.text(line))].join("\n"));
  return parts;
}

/** A shop that closed after the message had gone. */
export function lateClosingText(night: Night, shopId: number, { locale, style }: FormatOptions): string {
  const k = styleKit(style);
  const L = WORDS[locale];
  const s = night.shops.find((shop) => shop.id === shopId);
  if (!s || s.closedAt === null) return "";
  const at = locale === "es" ? closedAtText(s.closedAt, night.date).replace(/^A/, "a").replace(/^E/, "e") : `at ${formatTimeMadrid(s.closedAt)}.`;
  const cash = cashText(s.told.cash, locale);
  const lines = [
    `${[s.told.money === null ? capital(L.noSales) : L.sales(moneyText(s.told.money, locale)), ...(cash === null ? [] : [cash])].join(", ")}.`,
    [...(wasteText(s.told, locale) === null ? [] : [`${L.waste} ${wasteText(s.told, locale)}.`]), ...(s.told.counts ? [L.counted(fmtInt(s.told.counts[0], locale), fmtInt(s.told.counts[1], locale))] : [])].join(" "),
    ...(s.hidden === null ? [] : [capital(hiddenText(s, locale) ?? "")]),
    ...(s.typed === null ? [] : [typedSentence(s.typed, locale)]),
    ...oddLines(s, locale),
  ].filter((line) => line !== "");
  return [k.bold(L.closedNow(s.name, at)), ...lines.map((line) => k.text(line))].join("\n");
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What changed since it was last told. null = nothing. */
function changedLine(s: NightShop, before: ToldShop | undefined, dayName: string | null, locale: BotLocale): string | null {
  // A shop that was shut, and of which nothing was said, is no news.
  if (before === undefined && s.shut) return null;
  const L = WORDS[locale];
  const c = changes(before, s.told);
  if (!c.open && !c.money && !c.cash && !c.waste && !c.hid && !c.typed) return null;
  const cash = cashText(s.told.cash, locale);
  const said = [
    ...(s.open && (c.open || before === undefined) ? [L.open] : []),
    ...(c.money || c.cash ? [s.told.money === null ? L.noSales : moneyText(s.told.money, locale)] : []),
    ...((c.money || c.cash) && cash !== null && !(s.open && s.told.cash?.status === "none") ? [cash] : []),
    ...(c.waste ? [`${L.waste.toLowerCase()} ${wasteText(s.told, locale) ?? fmtKg(0, locale)}`] : []),
  ];
  if (said.length === 0 && !c.hid && !c.typed) said.push(L.hasClosed);
  const hidden = c.hid ? hiddenText(s, locale) : null;
  const typed = c.typed && s.typed !== null ? typedSentence(s.typed, locale) : null;
  const who = dayName !== null ? `${s.name}, ${dayName}` : before === undefined || (before.open && !s.open) ? s.name : `${s.name}, ${L.now}`;
  return `${who}: ${[...(said.length > 0 ? [`${said.join(", ")}.`] : []), ...(hidden === null ? [] : [said.length > 0 ? capital(hidden) : hidden]), ...(typed === null ? [] : [typed])].join(" ")}`;
}

export interface MorningLines {
  lines: string[];
  /** What the owner knows of each day once these lines are sent. */
  told: Record<string, Told>;
}

/** The end of the 04:30 message: what came in, or was put right, after the last word about it. */
export function morningLines(days: ReadonlyArray<{ night: Night; told: Told }>, yesterday: string, locale: BotLocale): MorningLines {
  const lines: string[] = [];
  const told: MorningLines["told"] = {};
  for (const { night, told: before } of [...days].sort((a, b) => b.night.date.localeCompare(a.night.date))) {
    if (night.silent) continue;
    const dayName = night.date === yesterday ? null : locale === "es" ? shortDay(night.date) : fmtIsoDate(night.date);
    for (const s of night.shops) {
      const line = changedLine(s, before[String(s.id)], dayName, locale);
      if (line === null) continue;
      lines.push(line);
      told[night.date] = { ...(told[night.date] ?? {}), [String(s.id)]: s.told };
    }
  }
  return { lines, told };
}

export function morningBlock(lines: readonly string[], locale: BotLocale, k: StyleKit): string {
  return [k.bold(WORDS[locale].lastNight), ...lines.map((line) => k.text(line))].join("\n");
}
