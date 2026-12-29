import type { PaymentMethod, RecordSaleRequest, ShopId } from "@/lib/contracts";
import { lineTotal, offerTotal, sumEur, type Offer } from "@/lib/money";

/**
 * Active customer ticket (pure state). One line per weighing: two bags of the
 * same product are two lines, exactly as they were weighed.
 *
 * Packaged goods are one line per product and terms: each tap is one unit more. A price
 * or offer published meanwhile starts a second line; the units already there keep theirs.
 *
 * line_total mirrors record_sale(): round(grams × price / 1000, 2), or offerTotal(). The
 * server recomputes it authoritatively; the client value is what the customer sees.
 */

/** RecordSaleRequestSchema allows 1..200 items. */
export const MAX_TICKET_LINES = 200;
/** GramsSchema caps a single line at 100 kg. */
export const MAX_LINE_GRAMS = 100_000;

/** UnitsSchema caps a line of packaged goods. */
export const MAX_LINE_UNITS = 1000;

export interface WeighedLine {
  line_id: string;
  product_id: string;
  name: string;
  grams: number;
  price_per_kg: number;
  line_total: number;
}

export interface UnitLine {
  line_id: string;
  product_id: string;
  name: string;
  units: number;
  unit_price: number;
  /** As it was when the first of these units was tapped; null = none. */
  offer: Offer | null;
  line_total: number;
}

export type TicketLine = WeighedLine | UnitLine;

export const isUnitLine = (line: TicketLine): line is UnitLine => "units" in line;

export type NewTicketLine = Omit<WeighedLine, "line_total">;
/** One unit tapped: `line_id` is used only if it starts a line. */
export type NewUnit = Omit<UnitLine, "line_total" | "units">;

export interface TicketState {
  lines: readonly TicketLine[];
}

export const EMPTY_TICKET: TicketState = { lines: [] };

export type TicketAction =
  | { type: "add"; line: NewTicketLine }
  | { type: "addUnit"; line: NewUnit }
  /** The last unit takes its line with it. */
  | { type: "lessUnit"; lineId: string }
  | { type: "remove"; lineId: string }
  /** Drops exactly the lines that were charged: anything weighed while "Cobrar" was storing the sale stays. */
  | { type: "removeMany"; lineIds: readonly string[] }
  /** The same by quantity: a unit tapped meanwhile stays on its line. */
  | { type: "charged"; lines: readonly TicketLine[] }
  | { type: "clear" };

export function isValidNewLine(line: NewTicketLine): boolean {
  return (
    line.line_id.length > 0 &&
    line.product_id.length > 0 &&
    Number.isInteger(line.grams) &&
    line.grams > 0 &&
    line.grams <= MAX_LINE_GRAMS &&
    Number.isFinite(line.price_per_kg) &&
    line.price_per_kg >= 0
  );
}

export function createTicketLine(line: NewTicketLine): WeighedLine {
  return { ...line, line_total: lineTotal(line.grams, line.price_per_kg) };
}

const unitLine = (line: NewUnit, units: number): UnitLine => ({ ...line, units, line_total: offerTotal(units, line.unit_price, line.offer) });

/** The line the next unit on these terms goes to. */
export function lineOfUnits(lines: readonly TicketLine[], { product_id, unit_price, offer }: Pick<UnitLine, "product_id" | "unit_price" | "offer">): UnitLine | undefined {
  return lines.filter(isUnitLine).find((l) => l.product_id === product_id && l.unit_price === unit_price && l.offer?.units === offer?.units && l.offer?.price === offer?.price);
}

/** A unit line with another number of units; with none it goes. */
function withUnits(lines: readonly TicketLine[], line: UnitLine, units: number): TicketState {
  const terms: NewUnit = { line_id: line.line_id, product_id: line.product_id, name: line.name, unit_price: line.unit_price, offer: line.offer };
  const next = lines.flatMap((l) => (l.line_id !== line.line_id ? [l] : units > 0 ? [unitLine(terms, units)] : []));
  return next.length === 0 ? EMPTY_TICKET : { lines: next };
}

export function ticketReducer(state: TicketState, action: TicketAction): TicketState {
  switch (action.type) {
    case "add": {
      if (!isValidNewLine(action.line) || state.lines.length >= MAX_TICKET_LINES) return state;
      if (state.lines.some((l) => l.line_id === action.line.line_id)) return state;
      return { lines: [...state.lines, createTicketLine(action.line)] };
    }
    case "addUnit": {
      const { line } = action;
      if (!line.line_id || !line.product_id || !(line.unit_price > 0)) return state;
      const open = lineOfUnits(state.lines, line);
      if (open) return open.units >= MAX_LINE_UNITS ? state : withUnits(state.lines, open, open.units + 1);
      return state.lines.length >= MAX_TICKET_LINES ? state : { lines: [...state.lines, unitLine(line, 1)] };
    }
    case "lessUnit": {
      const line = state.lines.filter(isUnitLine).find((l) => l.line_id === action.lineId);
      return line ? withUnits(state.lines, line, line.units - 1) : state;
    }
    case "charged": {
      let next = state;
      for (const sold of action.lines) {
        const line = next.lines.find((l) => l.line_id === sold.line_id);
        if (!line) continue;
        if (isUnitLine(line)) next = withUnits(next.lines, line, line.units - (isUnitLine(sold) ? sold.units : line.units));
        else next = ticketReducer(next, { type: "remove", lineId: line.line_id });
      }
      return next.lines.length === 0 && state.lines.length > 0 ? EMPTY_TICKET : next;
    }
    case "remove": {
      const lines = state.lines.filter((l) => l.line_id !== action.lineId);
      return lines.length === state.lines.length ? state : { lines };
    }
    case "removeMany": {
      const ids = new Set(action.lineIds);
      const lines = state.lines.filter((l) => !ids.has(l.line_id));
      if (lines.length === state.lines.length) return state;
      return lines.length === 0 ? EMPTY_TICKET : { lines };
    }
    case "clear":
      return state.lines.length === 0 ? state : EMPTY_TICKET;
  }
}

export function ticketTotal(lines: readonly TicketLine[]): number {
  return sumEur(lines.map((l) => l.line_total));
}

export interface SaleRequestParams {
  lines: readonly TicketLine[];
  shopId: ShopId;
  paymentMethod: PaymentMethod;
  /** Client UUID: the idempotency key for offline retries. */
  saleId: string;
  /** ISO timestamp of the "Cobrar" tap. */
  soldAt: string;
  deviceId?: string;
}

/** Builds the wire payload. Callers still validate it with RecordSaleRequestSchema before queueing. */
export function toRecordSaleRequest(p: SaleRequestParams): RecordSaleRequest {
  return {
    sale_id: p.saleId,
    shop_id: p.shopId,
    payment_method: p.paymentMethod,
    items: p.lines.map((l) =>
      isUnitLine(l)
        ? { product_id: l.product_id, units_sold: l.units, unit_price: l.unit_price, ...(l.offer ? { offer_units: l.offer.units, offer_price: l.offer.price } : {}) }
        : { product_id: l.product_id, grams_sold: l.grams, price_per_kg: l.price_per_kg },
    ),
    sold_at: p.soldAt,
    ...(p.deviceId ? { device_id: p.deviceId } : {}),
  };
}
