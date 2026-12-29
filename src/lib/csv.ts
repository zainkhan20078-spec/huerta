import type { Quantity } from "./quantity";

/**
 * CSV that a Spanish Excel opens correctly: UTF-8 with BOM (accents and €), ";" between
 * fields, a decimal comma, no thousands separators and CRLF line ends.
 *
 * Text is guarded against formula injection. Product names come from scanned supplier
 * invoices, so a cell such as =HYPERLINK(…) must stay text: a leading apostrophe does that
 * in Excel, LibreOffice and Sheets. Numbers are built here from integers and are never
 * guarded, so "-1,250" stays a number.
 */

/** A number cell, already formatted. Make one with csvQuantity, csvEur, csvInt or csvFactor. */
export interface CsvNumber {
  readonly number: string;
}

/** Text (guarded and quoted), a number, or an empty cell. */
export type CsvCell = string | CsvNumber | null;

const BOM = "\uFEFF";
const DELIMITER = ";";
const EOL = "\r\n";

/**
 * Characters that make a spreadsheet read a cell as a formula when they come first (also after
 * spaces, and in their full-width forms), plus the tab and line breaks OWASP lists.
 */
const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/u;

/** Control characters other than tab and line breaks have no place in a text cell. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function guardText(value: string): string {
  const clean = value.replace(CONTROL_CHARS, "");
  return FORMULA_START.test(clean) ? `'${clean}` : clean;
}

function fixed(decimals: number): Intl.NumberFormat {
  return new Intl.NumberFormat("es-ES", { useGrouping: false, minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

const KG = fixed(3);
const EUR = fixed(2);
const INT = fixed(0);

/** A quantity in the figures of its unit: grams as "12,345" (kg), units as "36". State the unit in a header or column. */
export function csvQuantity({ amount, unit }: Quantity): CsvNumber {
  const formats = { g: () => KG.format(amount / 1000 + 0), unit: () => INT.format(amount + 0) };
  return { number: formats[unit]() };
}

/** Integer cents -> "1234,50" (€). */
export function csvEur(cents: number): CsvNumber {
  return { number: EUR.format(cents / 100 + 0) };
}

/** A count (crates, lines). */
export function csvInt(value: number): CsvNumber {
  return { number: INT.format(value + 0) };
}

/** A factor or multiplier, up to two decimals: 1.3 -> "1,30". */
export function csvFactor(value: number): CsvNumber {
  return { number: EUR.format(value + 0) };
}

function renderCell(cell: CsvCell): string {
  if (cell === null) return "";
  if (typeof cell === "string") return `"${guardText(cell).replaceAll('"', '""')}"`;
  return cell.number;
}

/** The whole file as a string; encode it as UTF-8 (a Blob does) and the BOM leads it. */
export function buildCsv(rows: ReadonlyArray<ReadonlyArray<CsvCell>>): string {
  return BOM + rows.map((row) => row.map(renderCell).join(DELIMITER)).join(EOL) + EOL;
}
