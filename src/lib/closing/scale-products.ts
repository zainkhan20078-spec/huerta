import { z } from "zod";
import { formatCount, formatEur, formatKg, formatKgNumber, formatPriceNumber, scaleAmountRange, toCents, type Offer } from "@/lib/money";
import { padValue } from "@/lib/pos/pad";
import { ScaleSalesPayloadSchema, type TillEventPayload } from "./events";
import { productsProblem, restOf } from "./questions";

/**
 * "Añadir productos": the owner types, for one day, the lines that the shop's own scale printed, against the sums
 * printed on the same paper. Nothing is filled in from the lines themselves: the printed sums are the check.
 * Money is in whole cents and weight in whole grams until it is sent. Pure and client-safe.
 */

type ScaleSales = TillEventPayload<"scale_sales">;
type Used = Extract<ScaleSales["scales"][number], { printed_total: number }>;
export type ScaleProducts = NonNullable<Used["products"]>;

/** `product`: "" = not said yet, "-" = "No está en Huerta", else its id. */
export const NOT_IN_HUERTA = "-";

export const FormRowSchema = z.object({
  key: z.string(),
  code: z.string(),
  product: z.string(),
  qty: z.string(),
  amount: z.string(),
  /** Only for a line that is not in Huerta: nothing else says whether it is weighed. */
  byUnit: z.boolean().optional(),
  /** As they were stored before; sent again unchanged. */
  plu: z.string().optional(),
  name: z.string().optional(),
  operations: z.number().optional(),
});
export type FormRow = z.infer<typeof FormRowSchema>;

export const ScaleFormSchema = z.object({
  no: z.number(),
  articles: z.string(),
  grams: z.string(),
  amount: z.string(),
  noProduct: z.string(),
  discounts: z.string(),
  returns: z.string(),
  rows: z.array(FormRowSchema),
});
export type ScaleForm = z.infer<typeof ScaleFormSchema>;

/** What is kept in the browser at every key. */
export const ProductsDraftSchema = z.object({
  /** The total it was typed for. */
  bookingId: z.string(),
  scales: z.array(ScaleFormSchema),
  /** The last attempt: a second try of the same entry is the same entry. */
  sending: z.object({ id: z.string(), at: z.string(), payload: z.string() }).optional(),
});
export type ProductsDraft = z.infer<typeof ProductsDraftSchema>;

export interface FormProduct {
  id: string;
  name: string;
  unit: boolean;
  /** The price when the shop shut that day: €/kg or € a unit, in cents. null = it had none. */
  priceCents: number | null;
  offer: Offer | null;
}

export interface StoredRow {
  code: string | null;
  plu: string | null;
  name: string | null;
  product: string | null;
  operations: number | null;
  grams: number | null;
  units: number | null;
  amount: number;
}

export interface BookedScale {
  no: number;
  total: number | null;
  unused: boolean;
  wasReset: boolean | null;
  /** The paper still held an earlier day. */
  deducts: boolean;
  printed: { articles: number; grams: number | null; amount: number; noProduct: number | null; returns: number | null; discounts: number | null } | null;
  rows: StoredRow[];
}

/** A total of one day as the server has it. */
export interface Booked {
  id: string;
  day: string;
  answers: Record<string, unknown>;
  scales: BookedScale[];
}

let keys = 0;
const newKey = () => `r${Date.now().toString(36)}-${(keys += 1)}`;
export const emptyRow = (): FormRow => ({ key: newKey(), code: "", product: "", qty: "", amount: "" });

// -- what is typed --------------------------------------------------------------------------------------------------

/** "1.204,80", "20.5", "282,25+310,15" or with "€": the figure as the number pad reads it. */
function parse(text: string, kind: "eur" | "kg"): number | null {
  const terms = text.replace(/\s|€|kg/gi, "").split("+");
  const plain = terms.map((term) => {
    if (term.includes(",")) return /^\d{1,3}(\.\d{3})+,\d*$/.test(term) ? term.replace(/\./g, "") : term;
    // A lone dot is a decimal point, but "1.250" € is one thousand two hundred and fifty.
    if (kind === "eur" && /^\d{1,3}(\.\d{3})+$/.test(term)) return term.replace(/\./g, "");
    return term.replace(".", ",");
  });
  return padValue(plain.join("+"), kind);
}

/** Whole cents, or null where it is no amount. */
export const parseAmount = (text: string): number | null => parse(text, "eur");
/** Whole grams. */
export const parseWeight = (text: string): number | null => parse(text, "kg");
const parseWhole = (text: string): number | null => (/^\d{1,6}$/.test(text.trim()) ? Number(text.trim()) : null);

export interface Pasted {
  code: string;
  qty: string;
  amount: string;
}

/** Lines of "código peso importe", also with a name between them or tabs from a sheet. */
export function parsePasted(text: string): { rows: Pasted[]; skipped: string[] } {
  const rows: Pasted[] = [];
  const skipped: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const tokens = line.replace(/€|\bkg\b/gi, " ").split(/[\s;]+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const [code, qty, amount] = [tokens[0], tokens.at(-2) ?? "", tokens.at(-1) ?? ""];
    if (tokens.length >= 3 && /^\d{1,20}$/.test(code) && parseWeight(qty) !== null && parseAmount(amount) !== null) rows.push({ code, qty, amount });
    else skipped.push(line.trim());
  }
  return { rows, skipped };
}

const isBlank = (row: FormRow) => row.qty.trim() === "" && row.amount.trim() === "";

/** A pasted line fills the empty line of its code, or becomes a new one. */
export function mergePasted(rows: readonly FormRow[], pasted: readonly Pasted[], codes: ReadonlyMap<string, string>): FormRow[] {
  const merged = rows.filter((r) => r.code.trim() !== "" || !isBlank(r));
  for (const { code, qty, amount } of pasted) {
    const at = merged.findIndex((r) => r.code.trim() === code && isBlank(r));
    if (at >= 0) merged[at] = { ...merged[at], qty, amount };
    else merged.push({ ...emptyRow(), code, product: codes.get(code) ?? "", qty, amount });
  }
  return merged;
}

// -- one scale against its paper ------------------------------------------------------------------------------------

export interface Check {
  /** What would be sent; null while something is missing or does not match. */
  products: ScaleProducts | null;
  /** The lines that are complete, as far as they go. */
  rows: ScaleProducts["rows"];
  /** Why it cannot be saved yet, in one sentence; null = it can. */
  blocker: string | null;
  /** The line the sentence is about. */
  blockerRow: string | null;
  warnings: string[];
  /** Nothing typed at all: this scale simply has no products. */
  untouched: boolean;
  totalCents: number;
  /** Money of the lines that are not in Huerta. */
  outsideCents: number;
}

const rowName = (row: FormRow, i: number) => (row.code.trim() === "" ? `Línea ${i + 1}` : `Línea ${row.code.trim()}`);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function checkScale(form: ScaleForm, total: number, byId: ReadonlyMap<string, FormProduct>): Check {
  const totalCents = toCents(total);
  const rows: ScaleProducts["rows"] = [];
  const warnings: string[] = [];
  const codes = new Set<string>();
  const products = new Set<string>();
  let blocker: string | null = null;
  let blockerRow: string | null = null;
  let outsideCents = 0;
  const block = (text: string, key: string | null = null) => {
    if (blocker !== null) return;
    blocker = text;
    blockerRow = key;
  };

  form.rows.forEach((row, i) => {
    // A line of a known code with nothing on it was not on the paper.
    if (isBlank(row)) return;
    const name = rowName(row, i);
    const product = byId.get(row.product);
    if (row.product !== NOT_IN_HUERTA && !product) return block(`${name}: falta decir qué producto es.`, row.key);
    const unit = product ? product.unit : row.byUnit === true;
    if (row.qty.trim() === "") return block(`${name}: ${unit ? "faltan las unidades" : "falta el peso"}.`, row.key);
    const qty = unit ? parseWhole(row.qty) : parseWeight(row.qty);
    if (qty === null || qty < 1) return block(`${name}: ${unit ? "unidades enteras" : "el peso no se entiende"}.`, row.key);
    if (row.amount.trim() === "") return block(`${name}: falta el importe.`, row.key);
    const cents = parseAmount(row.amount);
    if (cents === null) return block(`${name}: el importe no se entiende.`, row.key);
    const code = row.code.trim();
    if (code !== "") {
      if (codes.has(code)) block(`El código ${code} está dos veces.`, row.key);
      codes.add(code);
    }
    if (product) {
      const twice = `${product.name} está en dos líneas. Si en el papel son dos, está bien.`;
      if (products.has(product.id) && !warnings.includes(twice)) warnings.push(twice);
      products.add(product.id);
    } else outsideCents += cents;
    rows.push({
      ...(product ? { product_id: product.id } : {}),
      ...(code !== "" ? { code } : {}),
      ...(row.plu ? { plu: row.plu } : {}),
      ...(row.name ? { name: row.name } : {}),
      ...(unit ? { units: qty } : { grams: qty }),
      amount: cents / 100,
      ...(row.operations ? { operations: row.operations } : {}),
    });
  });

  const fields = [form.articles, form.grams, form.amount, form.noProduct, form.discounts, form.returns];
  const untouched = form.rows.every(isBlank) && fields.every((f) => f.trim() === "");

  const articles = parseWhole(form.articles);
  const weighed = rows.some((r) => r.grams !== undefined);
  const grams = form.grams.trim() === "" ? undefined : parseWeight(form.grams);
  const amount = parseAmount(form.amount);
  const optional = (text: string, label: string): number | undefined => {
    if (text.trim() === "") return undefined;
    const cents = parseAmount(text);
    if (cents === null) block(`«${label}» no se entiende.`);
    return cents === null || cents === 0 ? undefined : cents / 100;
  };
  const noProduct = optional(form.noProduct, "Vendido sin artículo");
  const discounts = optional(form.discounts, "Descuentos");
  const returns = optional(form.returns, "Devoluciones");

  if (rows.length === 0) block("Falta la primera línea del papel.");
  if (articles === null || articles < 1) block("Falta «Artículos distintos» del papel.");
  if (amount === null) block("Falta «Suma de importes» del papel.");
  if (grams === null) block("«Suma de pesos» no se entiende.");
  if (grams === undefined && weighed) block("Falta «Suma de pesos» del papel.");

  let out: ScaleProducts | null = null;
  if (blocker === null && articles !== null && amount !== null && grams !== null) {
    out = {
      articles,
      ...(grams === undefined ? {} : { grams }),
      amount: amount / 100,
      ...(noProduct ? { no_product: noProduct } : {}),
      ...(returns ? { returns } : {}),
      ...(discounts ? { discounts } : {}),
      rows,
    };
    const rest = restOf(out, total);
    const problem = productsProblem(out, total);
    const short = (value: number) => (value > 0 ? "faltan" : "sobran");
    if (problem === "articles") block(rest.articles > 0 ? `${rest.articles === 1 ? "Falta" : "Faltan"} ${formatCount(rest.articles, ARTICLES)}.` : `${rest.articles === -1 ? "Sobra" : "Sobran"} ${formatCount(-rest.articles, ARTICLES)}.`);
    else if (problem === "amount" && Math.abs(toCents(rest.amount)) * 100 > toCents(out.amount)) block(`Las líneas no llegan a la suma del papel: ${short(rest.amount)} ${formatEur(Math.abs(rest.amount))}.`);
    else if (problem === "amount") block(`Los dos papeles no dan lo mismo: ${short(rest.takings)} ${formatEur(Math.abs(rest.takings))}.`);
    else if (problem === "weight") block(`Los pesos no llegan a la suma del papel: ${short(rest.grams)} ${formatKg(Math.abs(rest.grams))}.`);
    if (problem !== null) out = null;
  }
  return { products: out, rows, blocker, blockerRow, warnings, untouched, totalCents, outsideCents };
}

const ARTICLES = { one: "artículo", other: "artículos" } as const;

export interface Overview {
  /** What the lines still miss of each printed sum: positive = missing. null = that sum is not typed. */
  articles: number | null;
  grams: number | null;
  amount: number | null;
  /** What the lines and the other figures miss of the takings of the scale, in cents. */
  takings: number;
}

/** The rest nothing explains yet, shown at every key. */
export function overview(check: Check, form: ScaleForm): Overview {
  const cents = sum(check.rows.map((r) => toCents(r.amount)));
  const articles = parseWhole(form.articles);
  const grams = parseWeight(form.grams);
  const amount = parseAmount(form.amount);
  return {
    articles: articles === null ? null : articles - check.rows.length,
    grams: grams === null ? null : grams - sum(check.rows.map((r) => r.grams ?? 0)),
    amount: amount === null ? null : amount - cents,
    takings: check.totalCents - (cents + (parseAmount(form.noProduct) ?? 0) - (parseAmount(form.returns) ?? 0) - (parseAmount(form.discounts) ?? 0)),
  };
}

/** A line whose money is away from the price of that day. It is how an old price on the scale shows; it stops nothing. */
export function priceHint(row: FormRow, product: FormProduct | undefined): string | null {
  if (!product || product.priceCents === null) return null;
  const qty = product.unit ? parseWhole(row.qty) : parseWeight(row.qty);
  const cents = parseAmount(row.amount);
  if (!qty || cents === null) return null;
  let low: number;
  let high: number;
  if (product.unit) {
    const range = scaleAmountRange(qty, product.priceCents / 100, product.offer);
    [low, high] = [toCents(range.low), toCents(range.high)];
  } else low = high = Math.round((qty * product.priceCents) / 1000);
  const off = Math.max(low - cents, cents - high);
  if (off <= Math.max(1, high / 100)) return null;
  const each = formatPriceNumber(Math.round(product.unit ? cents / qty : (cents * 1000) / qty) / 100);
  return `Sale a ${each} €${product.unit ? " la unidad" : "/kg"} y el precio de ese día era ${formatPriceNumber(product.priceCents / 100)}.`;
}

// -- what is sent ---------------------------------------------------------------------------------------------------

const Answers = ScaleSalesPayloadSchema.shape.answers.unwrap().shape;
type AnswerSet = NonNullable<ScaleSales["answers"]>;

/** Those of the stored ones that the server still knows. */
function keptAnswers(stored: Record<string, unknown>): AnswerSet {
  return Object.fromEntries(Object.entries(stored).filter(([key, value]) => Object.hasOwn(Answers, key) && Answers[key as keyof typeof Answers].safeParse(value).success)) as AnswerSet;
}

/**
 * The same total once more, with its products: it takes the place of the one that is there. The money of each scale
 * and what was said about it stay as they were.
 */
export function payloadOf(booked: Booked, products: ReadonlyMap<number, ScaleProducts>, answers: AnswerSet): ScaleSales {
  const all = { ...keptAnswers(booked.answers), ...answers };
  return {
    day_from: booked.day,
    replaces: booked.id,
    scales: booked.scales.map((s) => {
      if (s.unused || s.total === null) return { scale_no: s.no, unused: true as const };
      const own = products.get(s.no);
      return { scale_no: s.no, printed_total: s.total, was_reset: s.wasReset === true, deducts: false, ...(own ? { products: own } : {}) };
    }),
    ...(Object.keys(all).length > 0 ? { answers: all } : {}),
  };
}

// -- what the screen opens with -------------------------------------------------------------------------------------

export interface ScaleCode {
  code: string;
  product: string;
}

const amountText = (value: number | null) => (value === null ? "" : formatPriceNumber(value));

function storedForm(no: number, scale: BookedScale & { printed: NonNullable<BookedScale["printed"]> }): ScaleForm {
  const { printed } = scale;
  return {
    no,
    articles: String(printed.articles),
    grams: printed.grams === null ? "" : formatKgNumber(printed.grams),
    amount: amountText(printed.amount),
    noProduct: amountText(printed.noProduct),
    discounts: amountText(printed.discounts),
    returns: amountText(printed.returns),
    rows: [
      ...scale.rows.map((r): FormRow => ({
        ...emptyRow(),
        code: r.code ?? "",
        product: r.product ?? NOT_IN_HUERTA,
        qty: r.units !== null ? String(r.units) : formatKgNumber(r.grams ?? 0),
        amount: amountText(r.amount),
        ...(r.product === null && r.units !== null ? { byUnit: true } : {}),
        ...(r.plu ? { plu: r.plu } : {}),
        ...(r.name ? { name: r.name } : {}),
        ...(r.operations ? { operations: r.operations } : {}),
      })),
      emptyRow(),
    ],
  };
}

/** Named by their place: the server and the browser draw the same lines. */
const stableKeys = (form: ScaleForm): ScaleForm => ({ ...form, rows: form.rows.map((row, i) => ({ ...row, key: `${form.no}.${i}` })) });

/**
 * `source` is the total whose products are put into the form: the one in force, or the one it replaced when the
 * total was corrected since. A scale without them starts with the codes the shop already knows, weighed goods first.
 */
export function draftOf(current: Booked, source: Booked, codes: readonly ScaleCode[], byId: ReadonlyMap<string, FormProduct>): ProductsDraft {
  const known = codes
    .filter((c) => byId.has(c.product))
    .sort((a, b) => Number(byId.get(a.product)!.unit) - Number(byId.get(b.product)!.unit) || a.code.localeCompare(b.code, "es", { numeric: true }));
  return {
    bookingId: current.id,
    scales: current.scales
      .filter((s) => !s.unused && s.total !== null)
      .map(({ no }) => {
        const stored = source.scales.find((s) => s.no === no);
        if (stored?.printed) return stableKeys(storedForm(no, { ...stored, printed: stored.printed }));
        const rows = [...known.map((c): FormRow => ({ ...emptyRow(), code: c.code, product: c.product })), emptyRow()];
        return stableKeys({ no, articles: "", grams: "", amount: "", noProduct: "", discounts: "", returns: "", rows });
      }),
  };
}
