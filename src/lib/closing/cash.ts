import { formatEur, sumEur } from "@/lib/money";
import type { TillEvent } from "./events";
import type { StepProgress } from "./status";
import type { CashMissing, CashMovement, ClosingDay } from "./types";

/**
 * "Contar el dinero" in the merged day, and how far it is. Pure. (G)
 *
 * The sum of an entry still on the tablet is not worked out here yet: it says "contado" until the server has
 * answered. G puts the sum in mergeCashCount().
 */

/** Without those taken back, and without the lines that take back. */
function netOf(movements: readonly CashMovement[], direction: "in" | "out"): number {
  const back = new Set(movements.map((m) => m.cancels));
  return sumEur(movements.filter((m) => m.direction === direction && m.cancels === null && !back.has(m.id)).map((m) => m.amount));
}

export function mergeCashMovement(day: ClosingDay, event: TillEvent): ClosingDay {
  if (event.kind !== "cash_movement" || day.movements.some((m) => m.id === event.event_id)) return day;
  const { payload } = event;
  let added: CashMovement;
  if ("cancels" in payload) {
    const old = day.movements.find((m) => m.id === payload.cancels);
    if (old === undefined || day.movements.some((m) => m.cancels === payload.cancels)) return day;
    added = { ...old, id: event.event_id, occurred_at: event.occurred_at, cancels: old.id };
  } else {
    added = { id: event.event_id, direction: payload.direction, reason: payload.reason, amount: payload.amount, occurred_at: event.occurred_at, cancels: null };
  }
  const movements = [...day.movements, added];
  return { ...day, movements, cash: { ...day.cash, cash_in: netOf(movements, "in"), cash_out: netOf(movements, "out") } };
}

/** The last count stands. A later version (the Bizum that was missing) repeats the hour of the first. */
export function mergeCashCount(day: ClosingDay, event: TillEvent): ClosingDay {
  if (event.kind !== "cash_count") return day;
  const { cash } = day;
  const { payload } = event;
  if (cash.status !== "none" && (cash.count_id === event.event_id || Date.parse(cash.counted_at) > Date.parse(payload.counted_at))) return day;
  const unknown: ReadonlyArray<readonly [CashMissing, number | null]> = [["opening_float", payload.opening_float], ["card", payload.card_total], ["bizum", payload.bizum_total]];
  return {
    ...day,
    cash: {
      status: "unknown",
      missing: unknown.flatMap(([name, amount]) => (amount === null ? [name] : [])),
      previous_day: null,
      opening_float: payload.opening_float,
      takings: null,
      takings_from: null,
      card_total: payload.card_total,
      bizum_total: payload.bizum_total,
      cash_in: cash.cash_in,
      cash_out: cash.cash_out,
      expected: null,
      counted: payload.counted,
      difference: null,
      float_left: payload.float_left,
      after_count: null,
      without_bizum: null,
      unsent_sales: 0,
      counted_at: payload.counted_at,
      count_id: event.event_id,
      versions: cash.status === "none" ? 1 : cash.versions + 1,
    },
  };
}

/** Counted is done, whatever it comes to. */
export function cashProgress({ cash }: ClosingDay): StepProgress {
  switch (cash.status) {
    case "none":
      return { status: "todo", figure: null };
    case "ok":
      return { status: "done", figure: "cuadra" };
    case "short":
      return { status: "done", figure: `faltan ${formatEur(Math.abs(cash.difference ?? 0))}` };
    case "over":
      return { status: "done", figure: `sobran ${formatEur(cash.difference ?? 0)}` };
    case "unknown":
      return { status: "done", figure: cash.missing.includes("bizum") ? "falta el Bizum" : "contado" };
  }
}
