import type { TillEvent } from "./events";

/** Every time in it, moved by `ms`: what the server does with `clock_offset`. */
export function movedBy(event: TillEvent, ms: number): TillEvent {
  const moved = (time: string) => new Date(Date.parse(time) + ms).toISOString();
  const occurred_at = moved(event.occurred_at);
  if (event.kind === "counts") {
    return { ...event, occurred_at, payload: { ...event.payload, items: event.payload.items.map((i) => ({ ...i, counted_at: moved(i.counted_at) })) } };
  }
  if (event.kind === "cash_count") {
    const { counted_at, card_at, bizum_at, counting_from, others_at } = event.payload;
    const times = Object.fromEntries(Object.entries({ card_at, bizum_at, counting_from, others_at }).flatMap(([name, at]) => (at === undefined ? [] : [[name, moved(at)]])));
    return { ...event, occurred_at, payload: { ...event.payload, ...times, counted_at: moved(counted_at) } };
  }
  return { ...event, occurred_at };
}

/** The same times, in ms. */
export function timesOf(event: TillEvent): number[] {
  const inside =
    event.kind === "counts"
      ? event.payload.items.map((i) => i.counted_at)
      : event.kind === "cash_count"
        ? [event.payload.counted_at, event.payload.card_at, event.payload.bizum_at, event.payload.counting_from, event.payload.others_at]
        : [];
  return [event.occurred_at, ...inside].flatMap((at) => (at === undefined ? [] : [Date.parse(at)]));
}
