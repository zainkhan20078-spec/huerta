import type { PaymentMethod, RecordSaleRequest, ShopId } from "@/lib/contracts";
import { lineTotal, sumEur } from "@/lib/money";

/**
 * Active customer ticket (pure state). One line per weighing: two bags of the
 * same product are two lines, exactly as they were weighed.
 *
 * line_total mirrors record_sale(): round(grams × price / 1000, 2). The server
 * recomputes it authoritatively; the client value is what the customer sees.
 */

/** RecordSaleRequestSchema allows 1..200 items. */
export const MAX_TICKET_LINES = 200;
/** GramsSchema caps a single line at 100 kg. */
export const MAX_LINE_GRAMS = 100_000;

export interface TicketLine {
  line_id: string;
  product_id: string;
  name: string;
  grams: number;
  price_per_kg: number;
  line_total: number;
}

export type NewTicketLine = Omit<TicketLine, "line_total">;

export interface TicketState {
  lines: readonly TicketLine[];
}

export const EMPTY_TICKET: TicketState = { lines: [] };

export type TicketAction =
  | { type: "add"; line: NewTicketLine }
  | { type: "remove"; lineId: string }
  /** Drops exactly the lines that were charged: anything weighed while "Cobrar" was storing the sale stays. */
  | { type: "removeMany"; lineIds: readonly string[] }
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

export function createTicketLine(line: NewTicketLine): TicketLine {
  return { ...line, line_total: lineTotal(line.grams, line.price_per_kg) };
}

export function ticketReducer(state: TicketState, action: TicketAction): TicketState {
  switch (action.type) {
    case "add": {
      if (!isValidNewLine(action.line) || state.lines.length >= MAX_TICKET_LINES) return state;
      if (state.lines.some((l) => l.line_id === action.line.line_id)) return state;
      return { lines: [...state.lines, createTicketLine(action.line)] };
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
    items: p.lines.map((l) => ({ product_id: l.product_id, grams_sold: l.grams, price_per_kg: l.price_per_kg })),
    sold_at: p.soldAt,
    ...(p.deviceId ? { device_id: p.deviceId } : {}),
  };
}
