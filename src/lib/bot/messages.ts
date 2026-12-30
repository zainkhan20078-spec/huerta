import type { BotLocale } from "@/lib/env";
import { formatCount, formatCratesCount, formatInt, formatStockKg, gramsToCrates, UNIT_WORDS } from "@/lib/money";
import { casesOf } from "@/lib/pos/unit-stock";
import { countedWhen, NO_STOCK_DATA, quartersText, stockLabel, type ShownStock } from "@/lib/stock";
import type { AnyTransferShortfall } from "@/lib/supabase/rpc-errors";
import { crateWord, fmtCrates, fmtKg, styleKit, type MessageStyle } from "./format";

/**
 * Owner-facing texts of the transfer flow (spec §S5.1) as pure functions, in Spanish
 * (default) and English. The English variants reproduce the spec wording EXACTLY:
 *   "Shop 1 requests 2 crates of Tomate Daniela from Shop 3"
 *   "Transfer approved. Shop 1 and Shop 3 inventories updated."
 * Buttons keep the spec wording ("✅ Aprobar" / "❌ Rechazar") in both locales.
 * The buying advice texts live in src/lib/forecast/messages.ts, the closing report
 * labels in src/lib/reports/nightly-format.ts.
 *
 * Functions returning a single sentence return RAW text: the sender escapes it
 * for its channel. Multi-line templates take a MessageStyle and escape themselves.
 */

export type { MessageStyle } from "./format";

// ---------------------------------------------------------------------------
// Transfer request (worker -> owner)
// ---------------------------------------------------------------------------

export interface TransferRequestView {
  transferId: string;
  /** Requesting / receiving shop (stock_transfers.to_shop_id). */
  toShopName: string;
  /** Shop that gives the stock (stock_transfers.from_shop_id). */
  fromShopName: string;
  productName: string;
  crates: number;
  /** stock_transfers.grams_amount; 0 for goods sold by unit. */
  grams: number;
  /** stock_transfers.units_amount: goods sold by unit, and then crateGrams is the units of a case. */
  units?: number;
  /** The stock of the product in the source shop, by the database's rule (rpc product_stock). */
  sourceStock: ShownStock;
  /** Grams of a crate; null when the stored weight is a mistake. */
  crateGrams: number | null;
  requestedBy: string | null;
}

export const TRANSFER_BUTTONS = { approve: "✅ Aprobar", reject: "❌ Rechazar" } as const;

/** Inline button labels (spec wording in both locales). */
export function transferButtons(locale: BotLocale): { approve: string; reject: string } {
  void locale;
  return TRANSFER_BUTTONS;
}

/** "Shop 1 requests 2 crates of Tomate Daniela from Shop 3" / "Shop 1 pide 2 cajas de Tomate Daniela a Shop 3" */
export function transferRequestHeadline(locale: BotLocale, v: Pick<TransferRequestView, "toShopName" | "fromShopName" | "productName" | "crates">): string {
  return locale === "es"
    ? `${v.toShopName} pide ${v.crates} ${crateWord(v.crates, locale)} de ${v.productName} a ${v.fromShopName}`
    : `${v.toShopName} requests ${v.crates} ${crateWord(v.crates, locale)} of ${v.productName} from ${v.fromShopName}`;
}

type CountedStock = Extract<ShownStock, { kind: "counted" }>;

/** The last count with its day: lib/stock's words in Spanish, the same facts in English. */
/** "36 uds"; "36 units" in English. */
const unitsText = (locale: BotLocale, units: number): string => (locale === "es" ? formatCount(units, UNIT_WORDS) : `${formatInt(units)} ${units === 1 ? "unit" : "units"}`);

function countedText(locale: BotLocale, stock: CountedStock, crateGrams: number | null): string {
  const { amount } = stock.quantity;
  // Without a crate weight, what was weighed stays in kilos.
  const byUnit = stock.quantity.unit === "unit";
  const weighed = !byUnit && crateGrams === null && stock.quarters === null && amount > 0;
  if (locale === "es" && !weighed) return stockLabel(stock, crateGrams ?? 0);
  const day = countedWhen(stock.at);
  const when =
    locale === "es" ? day : day === "contado hoy" ? "counted today" : day === "contado ayer" ? "counted yesterday" : `counted on ${day.slice(-5)}`;
  const more = !stock.arrivedSince ? "" : locale === "es" ? ", y ha llegado más" : ", and more has arrived";
  let counted = fmtKg(amount, locale);
  if (amount === 0) counted = "nothing";
  else if (byUnit) counted = unitsText(locale, amount);
  else if (stock.quarters !== null) counted = quartersText(stock.quarters).replace(/cajas?$/, stock.quarters <= 4 ? "crate" : "crates");
  else if (!weighed && crateGrams !== null) counted = `${fmtCrates(gramsToCrates(amount, crateGrams), locale)} crates`;
  return `${counted}, ${when}${more}`;
}

function sourceStockText(locale: BotLocale, { sourceStock, crateGrams }: TransferRequestView): string {
  if (sourceStock.kind === "unknown") return locale === "es" ? NO_STOCK_DATA : "no data";
  if (sourceStock.kind === "counted") return countedText(locale, sourceStock, crateGrams);
  const grams = Math.max(0, sourceStock.quantity.amount);
  if (sourceStock.quantity.unit === "unit") {
    const units = unitsText(locale, grams);
    return crateGrams === null ? units : `${fmtCrates(casesOf(grams, crateGrams), locale)} ${locale === "es" ? "cajas" : "cases"} (${units})`;
  }
  const kg = fmtKg(grams, locale);
  // No crates for a product whose stored crate weight is a mistake.
  return crateGrams === null ? kg : `${fmtCrates(gramsToCrates(grams, crateGrams), locale)} ${locale === "es" ? "cajas" : "crates"} (${kg})`;
}

function stockContext(locale: BotLocale, v: TransferRequestView): string {
  const stock = sourceStockText(locale, v);
  const asked = v.units === undefined ? `≈ ${fmtKg(v.grams, locale)}` : unitsText(locale, v.units);
  return `${asked} · ${locale === "es" ? `Stock en ${v.fromShopName}` : `${v.fromShopName} stock`}: ${stock}`;
}

/** Only known stock can be too little. */
function shortageWarning(locale: BotLocale, v: TransferRequestView): string | null {
  if (v.sourceStock.kind !== "current" || v.sourceStock.quantity.amount >= (v.units ?? v.grams)) return null;
  const amount = Math.max(0, v.sourceStock.quantity.amount);
  const have = v.units === undefined ? fmtKg(amount, locale) : unitsText(locale, amount);
  return locale === "es"
    ? `Atención: ${v.fromShopName} solo tiene ${have} registrados.`
    : `Warning: ${v.fromShopName} only has ${have} on record.`;
}

/** Full interactive request body (buttons are attached by the channel). */
export function transferRequestText(locale: BotLocale, style: MessageStyle, v: TransferRequestView): string {
  const k = styleKit(style);
  const lines = [k.bold(transferRequestHeadline(locale, v)), k.text(stockContext(locale, v))];
  const warning = shortageWarning(locale, v);
  if (warning) lines.push(k.text(warning));
  if (v.requestedBy) lines.push(k.text(locale === "es" ? `Pedido por: ${v.requestedBy}` : `Requested by: ${v.requestedBy}`));
  lines.push(k.text(`Ref. ${transferShortCode(v.transferId)}`));
  return lines.join("\n");
}

/** Single line (no newlines) for WhatsApp Content template variable {{1}}. */
export function transferRequestSummary(locale: BotLocale, v: TransferRequestView): string {
  return `${transferRequestHeadline(locale, v)} (${stockContext(locale, v)})`.replace(/\s*\n\s*/g, " ");
}

/** First 8 hex chars of the transfer id: the code the owner types on WhatsApp. */
export function transferShortCode(transferId: string): string {
  return transferId.slice(0, 8).toLowerCase();
}

/** "Responde APROBAR <code> o RECHAZAR <code>" */
export function whatsappReplyHint(locale: BotLocale, code: string): string {
  return locale === "es" ? `Responde APROBAR ${code} o RECHAZAR ${code}` : `Reply APPROVE ${code} or REJECT ${code}`;
}

// ---------------------------------------------------------------------------
// Transfer resolution (owner -> bot)
// ---------------------------------------------------------------------------

export interface TransferShops {
  toShopName: string;
  fromShopName: string;
}

/** EXACT spec text: "Transfer approved. Shop 1 and Shop 3 inventories updated." */
export function approvalReply(locale: BotLocale, s: TransferShops): string {
  return locale === "es"
    ? `Traspaso aprobado. Stock de ${s.toShopName} y ${s.fromShopName} actualizado.`
    : `Transfer approved. ${s.toShopName} and ${s.fromShopName} inventories updated.`;
}

export function rejectionReply(locale: BotLocale, s: TransferShops): string {
  return locale === "es"
    ? `Traspaso rechazado. No se ha movido stock entre ${s.toShopName} y ${s.fromShopName}.`
    : `Transfer rejected. No stock moved between ${s.toShopName} and ${s.fromShopName}.`;
}

export type ResolvedStatus = "approved" | "rejected";

export function alreadyResolvedReply(locale: BotLocale, status: ResolvedStatus): string {
  if (locale === "es") {
    return status === "approved"
      ? "Este traspaso ya estaba aprobado; no se ha vuelto a mover stock."
      : "Este traspaso ya estaba rechazado.";
  }
  return status === "approved" ? "This transfer was already approved; no stock was moved again." : "This transfer was already rejected.";
}

/** Approve on a rejected transfer, or reject on an approved one. */
export function conflictReply(locale: BotLocale, current: ResolvedStatus): string {
  if (locale === "es") {
    return current === "rejected"
      ? "No se puede aprobar: el traspaso ya fue rechazado."
      : "No se puede rechazar: el traspaso ya fue aprobado y el stock ya se movió.";
  }
  return current === "rejected"
    ? "Cannot approve: the transfer was already rejected."
    : "Cannot reject: the transfer was already approved and stock has moved.";
}

export function notFoundReply(locale: BotLocale): string {
  return locale === "es" ? "No encuentro ese traspaso. Puede que se haya borrado." : "Transfer not found. It may have been deleted.";
}

const enShort = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 });

/** An approval refused because the giving shop holds less than asked (null: how much is not known). */
export function notEnoughStockReply(locale: BotLocale, s: AnyTransferShortfall | null): string {
  const refused = locale === "es" ? "No se ha aprobado." : "Not approved.";
  if (!s) return locale === "es" ? `La tienda que da no tiene tanto stock. ${refused}` : `The giving shop does not have that much stock. ${refused}`;
  if ("available_units" in s) {
    return locale === "es"
      ? `${s.shop} solo tiene ${unitsText(locale, s.available_units)} de ${s.product} y se piden ${s.requested_units}. ${refused}`
      : `${s.shop} only has ${unitsText(locale, s.available_units)} of ${s.product} and ${s.requested_units} are asked. ${refused}`;
  }
  // Short figures, as the owner screens write them ("5 kg", "1 caja").
  const amount = (grams: number) => {
    const crates = Math.round(gramsToCrates(grams, s.crate_grams) * 10) / 10;
    if (locale === "es") return { kg: formatStockKg(grams), crates: formatCratesCount(crates) };
    return { kg: `${enShort.format(grams / 1000)} kg`, crates: `${enShort.format(crates)} ${crateWord(crates, locale)}` };
  };
  const has = amount(s.available_grams);
  const asked = amount(s.requested_grams);
  return locale === "es"
    ? `${s.shop} solo tiene ${has.kg} de ${s.product} (${has.crates}) y se piden ${asked.kg} (${asked.crates}). ${refused}`
    : `${s.shop} only has ${has.kg} of ${s.product} (${has.crates}) and ${asked.kg} (${asked.crates}) are asked. ${refused}`;
}

export function errorReply(locale: BotLocale): string {
  return locale === "es" ? "No se ha podido procesar. Inténtalo de nuevo en unos segundos." : "Something went wrong. Please try again in a few seconds.";
}

/** To a decision about a transfer that the database did not answer: it may have gone through. */
export function noAnswerReply(locale: BotLocale): string {
  return locale === "es"
    ? "La base de datos no responde y no se sabe si se ha hecho. Prueba otra vez en unos segundos: no se hará dos veces."
    : "The database did not answer, so it may or may not be done. Try again in a few seconds: it is never done twice.";
}

export function unauthorizedText(locale: BotLocale): string {
  return locale === "es" ? "No autorizado" : "Not authorized";
}

/** What the owner switched off in "Funciones" that stops the bot from acting. */
export type BotSwitchOff = "alerts" | "transfers";

export function switchedOffReply(locale: BotLocale, what: BotSwitchOff): string {
  if (locale === "es") {
    return what === "alerts"
      ? "Los avisos por mensaje están apagados. No se ha hecho nada: resuélvelo en el panel del encargado."
      : "Los traspasos están apagados en Funciones. No se ha hecho nada.";
  }
  return what === "alerts"
    ? "Message alerts are switched off. Nothing was done: use the owner dashboard."
    : "Transfers are switched off. Nothing was done.";
}

export type ToastKind = "approved" | "rejected" | "already_approved" | "already_rejected" | "not_found" | "conflict" | "error" | "unknown_action";

/** Short callback-query toast (Telegram limit: 200 chars). */
export function callbackToast(locale: BotLocale, kind: ToastKind): string {
  const es: Record<ToastKind, string> = {
    approved: "Traspaso aprobado",
    rejected: "Traspaso rechazado",
    already_approved: "Ya estaba aprobado",
    already_rejected: "Ya estaba rechazado",
    not_found: "Traspaso no encontrado",
    conflict: "El traspaso ya estaba resuelto",
    error: "Error. Inténtalo de nuevo",
    unknown_action: "Acción no reconocida",
  };
  const en: Record<ToastKind, string> = {
    approved: "Transfer approved",
    rejected: "Transfer rejected",
    already_approved: "Already approved",
    already_rejected: "Already rejected",
    not_found: "Transfer not found",
    conflict: "Transfer already resolved",
    error: "Error. Please try again",
    unknown_action: "Unknown action",
  };
  return (locale === "es" ? es : en)[kind];
}

export type ResultLineKind = "approved" | "rejected" | "not_found" | "approved_earlier" | "rejected_earlier";

/** Status line appended to the original request when its keyboard is removed. */
export function resultLine(locale: BotLocale, kind: ResultLineKind): string {
  const es: Record<ResultLineKind, string> = {
    approved: "✅ Aprobado",
    rejected: "❌ Rechazado",
    not_found: "Traspaso no encontrado",
    approved_earlier: "✅ Ya estaba aprobado",
    rejected_earlier: "❌ Ya estaba rechazado",
  };
  const en: Record<ResultLineKind, string> = {
    approved: "✅ Approved",
    rejected: "❌ Rejected",
    not_found: "Transfer not found",
    approved_earlier: "✅ Already approved",
    rejected_earlier: "❌ Already rejected",
  };
  return (locale === "es" ? es : en)[kind];
}

/** Reply to free-text messages the owner sends to the Telegram bot. */
export function telegramHelpText(locale: BotLocale): string {
  return locale === "es"
    ? "Hola. Los avisos de traspaso llegan aquí con los botones ✅ Aprobar y ❌ Rechazar. El cierre se envía entre las 21:30 y las 22:30, cuando cierra la última tienda, y la previsión de compras a las 04:30."
    : "Hi. Transfer requests arrive here with the ✅ Aprobar and ❌ Rechazar buttons. The closing report is sent between 21:30 and 22:30, when the last shop closes, and the buying advice at 04:30.";
}

export function whatsappHelpText(locale: BotLocale): string {
  return locale === "es"
    ? "Para aprobar o rechazar un traspaso responde APROBAR <código> o RECHAZAR <código> (el código aparece en cada aviso)."
    : "To approve or reject a transfer reply APPROVE <code> or REJECT <code> (the code is shown in each request).";
}

export function noPendingWithCode(locale: BotLocale, code: string): string {
  return locale === "es" ? `No hay ningún traspaso pendiente con el código ${code}.` : `There is no pending transfer with code ${code}.`;
}

export function ambiguousCode(locale: BotLocale, code: string, count: number): string {
  return locale === "es"
    ? `El código ${code} coincide con ${count} traspasos pendientes. Escribe más caracteres del código.`
    : `Code ${code} matches ${count} pending transfers. Send more characters of the code.`;
}
