import { describe, expect, it } from "vitest";
import { RecordSaleRequestSchema } from "@/lib/contracts";
import { roundHalfUp } from "@/lib/money";
import { createTicketLine, EMPTY_TICKET, MAX_TICKET_LINES, ticketReducer, ticketTotal, toRecordSaleRequest, type NewTicketLine, type TicketState } from "@/lib/pos/ticket";
import { checkScaleWeight, checkWeighing, isScaleUnavailable, parseTypedWeight, type WeighingInput } from "@/lib/pos/weighing";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

function line(id: string, grams: number, price: number, product = P1): NewTicketLine {
  return { line_id: id, product_id: product, name: "Tomate", grams, price_per_kg: price };
}

describe("ticket line math", () => {
  it("line_total = round((grams / 1000) * price_per_kg, 2)", () => {
    expect(createTicketLine(line("a", 1230, 2.99)).line_total).toBe(3.68);
    expect(createTicketLine(line("a", 500, 1.99)).line_total).toBe(1);
    expect(createTicketLine(line("a", 1005, 1)).line_total).toBe(1.01);
    expect(createTicketLine(line("a", 333, 3.33)).line_total).toBe(1.11);
  });

  it("matches the spec formula for a sweep of weights and prices", () => {
    for (const grams of [1, 5, 99, 250, 333, 1005, 1230, 4999, 15_000]) {
      for (const price of [0, 0.01, 0.99, 1.15, 2.99, 4.5, 12.35, 999.99]) {
        const expected = roundHalfUp(Number(((grams * Math.round(price * 100)) / 100000).toFixed(9)), 2);
        expect(createTicketLine(line("x", grams, price)).line_total).toBe(expected);
      }
    }
  });
});

describe("ticketReducer", () => {
  it("adds, removes and clears lines", () => {
    let s: TicketState = EMPTY_TICKET;
    s = ticketReducer(s, { type: "add", line: line("a", 1230, 2.99) });
    s = ticketReducer(s, { type: "add", line: line("b", 500, 1.99, P2) });
    expect(s.lines.map((l) => l.line_id)).toEqual(["a", "b"]);
    expect(ticketTotal(s.lines)).toBe(4.68);
    s = ticketReducer(s, { type: "remove", lineId: "a" });
    expect(s.lines.map((l) => l.line_id)).toEqual(["b"]);
    s = ticketReducer(s, { type: "clear" });
    expect(s).toBe(EMPTY_TICKET);
  });

  it("keeps two weighings of the same product as two lines", () => {
    let s = ticketReducer(EMPTY_TICKET, { type: "add", line: line("a", 1000, 2) });
    s = ticketReducer(s, { type: "add", line: line("b", 1000, 2) });
    expect(s.lines).toHaveLength(2);
  });

  it("ignores invalid weights, duplicate line ids and unknown removals (same reference)", () => {
    const s = ticketReducer(EMPTY_TICKET, { type: "add", line: line("a", 1230, 2.99) });
    expect(ticketReducer(s, { type: "add", line: line("z", 0, 2) })).toBe(s);
    expect(ticketReducer(s, { type: "add", line: line("z", -10, 2) })).toBe(s);
    expect(ticketReducer(s, { type: "add", line: line("z", 1.5, 2) })).toBe(s);
    expect(ticketReducer(s, { type: "add", line: line("z", 100_001, 2) })).toBe(s);
    expect(ticketReducer(s, { type: "add", line: line("a", 100, 2) })).toBe(s);
    expect(ticketReducer(s, { type: "remove", lineId: "nope" })).toBe(s);
    expect(ticketReducer(EMPTY_TICKET, { type: "clear" })).toBe(EMPTY_TICKET);
  });

  it("removeMany drops only the charged lines and keeps lines added while Cobrar was storing the sale", () => {
    let s: TicketState = EMPTY_TICKET;
    s = ticketReducer(s, { type: "add", line: line("a", 1230, 2.99) });
    s = ticketReducer(s, { type: "add", line: line("b", 500, 1.99, P2) });
    const charged = s.lines.map((l) => l.line_id);
    // The cashier weighs the next item before enqueue() resolves.
    s = ticketReducer(s, { type: "add", line: line("c", 800, 3) });
    s = ticketReducer(s, { type: "removeMany", lineIds: charged });
    expect(s.lines.map((l) => l.line_id)).toEqual(["c"]);
    expect(ticketTotal(s.lines)).toBe(2.4);

    expect(ticketReducer(s, { type: "removeMany", lineIds: ["a", "zz"] })).toBe(s);
    expect(ticketReducer(s, { type: "removeMany", lineIds: [] })).toBe(s);
    expect(ticketReducer(s, { type: "removeMany", lineIds: ["c"] })).toBe(EMPTY_TICKET);
  });

  it("caps a ticket at 200 lines (record_sale limit)", () => {
    let s: TicketState = EMPTY_TICKET;
    for (let i = 0; i < MAX_TICKET_LINES + 5; i++) s = ticketReducer(s, { type: "add", line: line(`l${i}`, 100, 1) });
    expect(s.lines).toHaveLength(MAX_TICKET_LINES);
  });

  it("totals without float drift", () => {
    let s: TicketState = EMPTY_TICKET;
    for (let i = 0; i < 10; i++) s = ticketReducer(s, { type: "add", line: line(`l${i}`, 100, 1) }); // 0.10 each
    expect(ticketTotal(s.lines)).toBe(1);
  });
});

describe("toRecordSaleRequest", () => {
  it("builds a payload that RecordSaleRequestSchema accepts", () => {
    let s = ticketReducer(EMPTY_TICKET, { type: "add", line: line("a", 1230, 2.99) });
    s = ticketReducer(s, { type: "add", line: line("b", 250, 4.5, P2) });
    const req = toRecordSaleRequest({
      lines: s.lines,
      shopId: 2,
      paymentMethod: "card",
      saleId: "33333333-3333-4333-8333-333333333333",
      soldAt: "2026-12-16T10:15:00.000Z",
      deviceId: "pos-abc",
    });
    expect(req).toEqual({
      sale_id: "33333333-3333-4333-8333-333333333333",
      shop_id: 2,
      payment_method: "card",
      items: [
        { product_id: P1, grams_sold: 1230, price_per_kg: 2.99 },
        { product_id: P2, grams_sold: 250, price_per_kg: 4.5 },
      ],
      sold_at: "2026-12-16T10:15:00.000Z",
      device_id: "pos-abc",
    });
    expect(RecordSaleRequestSchema.safeParse(req).success).toBe(true);
  });

  it("omits device_id when absent and an empty ticket fails validation", () => {
    const req = toRecordSaleRequest({ lines: [], shopId: 1, paymentMethod: "cash", saleId: "33333333-3333-4333-8333-333333333333", soldAt: "2026-12-16T10:15:00.000Z" });
    expect("device_id" in req).toBe(false);
    expect(RecordSaleRequestSchema.safeParse(req).success).toBe(false);
  });
});

describe("checkWeighing", () => {
  const ok: WeighingInput = { status: "connected", grams: 1230, stable: true, overload: false, stale: false };

  it("accepts a stable positive weight and captures the grams", () => {
    expect(checkWeighing(ok, 2.99)).toEqual({ ok: true, grams: 1230 });
    expect(checkWeighing({ ...ok, status: "simulated" }, 2.99, { simulator: true })).toEqual({ ok: true, grams: 1230 });
  });

  it("never accepts a simulated weight unless the simulator is switched on", () => {
    const simulated: WeighingInput = { ...ok, status: "simulated" };
    for (const check of [checkWeighing(simulated, 2.99), checkScaleWeight(simulated, { simulator: false })]) {
      expect(check).toEqual({ ok: false, problem: "simulator-off", message: "El simulador está apagado: pesa en la balanza" });
    }
  });

  it.each([
    [{ ...ok, status: "idle" as const }, "no-scale"],
    [{ ...ok, status: "unsupported" as const }, "no-scale"],
    [{ ...ok, status: "error" as const }, "no-scale"],
    [{ ...ok, stale: true }, "no-signal"],
    [{ ...ok, overload: true }, "overload"],
    [{ ...ok, grams: -10 }, "negative"],
    [{ ...ok, grams: 0 }, "no-weight"],
    [{ ...ok, stable: false }, "unstable"],
    [{ ...ok, grams: 100_001 }, "too-heavy"],
  ])("rejects %o with %s", (input, problem) => {
    const r = checkWeighing(input, 2.99);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toBe(problem);
  });

  it("uses the exact Spanish prompts", () => {
    const empty = checkWeighing({ ...ok, grams: 0 }, 2.99);
    const moving = checkWeighing({ ...ok, stable: false }, 2.99);
    expect(empty.ok ? "" : empty.message).toBe("Pon el producto en la balanza");
    expect(moving.ok ? "" : moving.message).toBe("Esperando peso estable");
  });

  it("refuses products without a price", () => {
    const r = checkWeighing(ok, 0);
    expect(r.ok ? null : r.problem).toBe("no-price");
  });

  it("refuses a weight so small that the line would come to 0,00 €", () => {
    expect(checkWeighing({ ...ok, grams: 5 }, 0.99)).toEqual({ ok: false, problem: "no-amount", message: "Muy poco peso: saldría a 0,00 €" });
    expect(checkWeighing({ ...ok, grams: 6 }, 0.99)).toEqual({ ok: true, grams: 6 });
    // Waste has no price: any gram counts.
    expect(checkScaleWeight({ ...ok, grams: 1 })).toEqual({ ok: true, grams: 1 });
  });
});

describe("checkScaleWeight (merma)", () => {
  const ok: WeighingInput = { status: "connected", grams: 1250, stable: true, overload: false, stale: false };

  it("needs only a stable weight: products without a price can be written off", () => {
    expect(checkScaleWeight(ok)).toEqual({ ok: true, grams: 1250 });
    expect(checkScaleWeight({ ...ok, grams: 100_000 })).toEqual({ ok: true, grams: 100_000 });
  });

  it.each([
    [{ ...ok, status: "idle" as const }, "no-scale"],
    [{ ...ok, stale: true }, "no-signal"],
    [{ ...ok, overload: true }, "overload"],
    [{ ...ok, grams: -1 }, "negative"],
    [{ ...ok, grams: 0 }, "no-weight"],
    [{ ...ok, stable: false }, "unstable"],
    [{ ...ok, grams: 100_001 }, "too-heavy"],
  ])("rejects %o with %s", (input, problem) => {
    const r = checkScaleWeight(input);
    expect(r.ok ? null : r.problem).toBe(problem);
  });
});

describe("a weight typed in kilos (merma without a live scale)", () => {
  it.each([
    ["0,350", 350],
    ["0.350", 350],
    ["1", 1000],
    ["12,5", 12_500],
    [" 0,001 ", 1],
    ["100", 100_000],
  ])("accepts %j as %i g", (raw, grams) => {
    expect(parseTypedWeight(raw)).toEqual({ ok: true, grams });
  });

  it.each(["", "0", "0,000", "-1", "100,001", "1.000,5", "0,0005", "dos", "1,2,3"])("refuses %j with a reason", (raw) => {
    const result = parseTypedWeight(raw);
    expect(result.ok ? "" : result.message).not.toBe("");
    expect(result.ok).toBe(false);
  });

  it("is offered only when there is no live reading to use", () => {
    const reading: WeighingInput = { status: "connected", grams: 0, stable: true, overload: false, stale: false };
    expect(isScaleUnavailable(checkScaleWeight({ ...reading, status: "idle" }))).toBe(true);
    expect(isScaleUnavailable(checkScaleWeight({ ...reading, stale: true }))).toBe(true);
    expect(isScaleUnavailable(checkScaleWeight({ ...reading, status: "simulated" }))).toBe(true);
    expect(isScaleUnavailable(checkScaleWeight(reading))).toBe(false);
    expect(isScaleUnavailable(checkScaleWeight({ ...reading, grams: 500, stable: false }))).toBe(false);
  });
});
