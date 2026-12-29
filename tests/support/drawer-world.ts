import type { PGlite } from "@electric-sql/pglite";
import { vi } from "vitest";
import { beyondPoll, careful, openingOf } from "@/lib/closing/cash";
import { countPayload, emptyForm, formOf, ownSum, readForm, sayCounted, sayFigure, shownOf, UNKNOWN, type CashDraft, type CashFormContext, type OwnSales } from "@/lib/closing/cash-form";
import { correctedTime } from "@/lib/closing/clock";
import { closingDayAt } from "@/lib/closing/closing-day";
import type { TillEventPayload, TillEventRequest } from "@/lib/closing/events";
import { mergedDay } from "@/lib/closing/merge";
import { CashResultSchema, ClosingInfoSchema, type CashResult, type ClosingInfo } from "@/lib/closing/types";
import type { RecordSaleRequest } from "@/lib/contracts";
import { ChargedLog } from "@/lib/offline/charged";
import { CASH_PREVIEW_ENDPOINT, EVENTS_ENDPOINT } from "@/lib/offline/outbox";
import { SALES_ENDPOINT } from "@/lib/offline/sale-queue";
import { addDays } from "@/lib/time";
import { setNow, value } from "../sql/helpers";
import { json, refusal, Tablet, type Tab } from "./till-world";

/**
 * One shop over several days: two tablets with the real queue and outbox, the real database, and beside them a drawer
 * with real money in it. Every step may say something of a drawer on five places (the database, both tablets, and
 * "Ver resultado"); each is held against the books of somebody who knows everything that was done on every tablet.
 * All amounts in cents.
 */

export const FIRST_DAY = "2026-11-02";
const MINUTE = 60_000;
const START = Date.parse(`${FIRST_DAY}T07:00:00.000Z`); // 08:00 in Madrid

/** One of the repaired faults, planted again. */
export type Fault = "bizum as a number" | "payment on today" | "the tablet's own sum" | "opening as a number";

export function dice(seed: number) {
  let s = (seed * 2_654_435_761) >>> 0 || 1;
  const next = () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 2 ** 32;
  };
  const upTo = (n: number) => Math.floor(next() * n);
  return { chance: (p: number) => next() < p, upTo, pick: <T>(list: readonly T[]): T => list[upTo(list.length)] };
}

interface Sale { at: number; day: string; cents: number; pay: "cash" | "card" | "bizum" }
interface Note { id: string; at: number; day: string; cents: number; by: Till; cancels?: string }
interface Count {
  id: string; day: string; made: number; from: number; at: number; cents: number; left: number | null; by: Till;
  /** null = filled in. */
  opening: number | null; card: boolean;
}
interface Till { name: string; tablet: Tablet; tab: Tab; online: boolean; log: ChargedLog; info: ClosingInfo | null; polledAt: number }

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) } as unknown as Storage;
};
const real = (at: number) => new Date(at).toISOString();

export class DrawerWorld {
  readonly d: ReturnType<typeof dice>;
  now = START;
  /** The money in the drawer, and what was taken out when closing: it is there again when somebody counts anew. */
  drawer = 10_000;
  private envelope = new Map<string, number>();
  private readonly openedWith = new Map<string, number>([[FIRST_DAY, 10_000]]);
  readonly sales: Sale[] = [];
  readonly notes: Note[] = [];
  readonly counts: Count[] = [];
  private unnoted: { day: string; cents: number }[] = [];
  /** Paid once the money was counted: the dialog says that it is noted the next day. */
  private tomorrow: number[] = [];
  readonly tills: Till[] = [];
  readonly story: string[] = [];
  /** How often something was said, by what was said. */
  readonly said: Record<string, number> = {};
  private ids = 0;

  /** `honest`: nothing is lost, noted late or said wrong. Then no drawer may ever be short or over. */
  constructor(readonly db: PGlite, readonly product: string, readonly seed: number, readonly honest: boolean, readonly fault: Fault | null = null) {
    this.d = dice(seed);
  }

  private id = () => `${String(this.seed % 100_000_000).padStart(8, "0")}-0000-4000-8000-${String(++this.ids).padStart(12, "0")}`;
  private tell = (line: string) => void this.story.push(`${real(this.now).slice(5, 16)}Z ${line}`);
  private today = () => closingDayAt(new Date(this.now));

  async open(): Promise<void> {
    await this.tick(0);
    for (const name of ["A", "B"]) {
      const till = { name, online: true, info: null, polledAt: 0 } as unknown as Till;
      till.tablet = new Tablet({ fetch: (url, init) => this.fetch(till, url, init) });
      till.tablet.device = `till-${name}`;
      // A clock that is wrong by more than the two minutes the server leaves alone.
      if (this.d.chance(0.2)) till.tablet.skew = (this.d.chance(0.5) ? -1 : 1) * (5 + this.d.upTo(120)) * MINUTE;
      till.log = new ChargedLog(((s) => () => s)(memory()), till.tablet.now);
      till.tablet.onSent = (sale) => till.log.add(sale.request);
      till.tab = till.tablet.open();
      this.tills.push(till);
      await till.tab.core.resume();
      // Both have worked here before: a tablet that never had a network once is no part of this.
      await this.sell(till);
      await this.sync(till);
      await this.sync(till);
    }
  }

  close(): void {
    for (const till of this.tills) for (const tab of [...till.tablet.tabs]) tab.kill();
  }

  private async tick(ms: number): Promise<void> {
    // A request that is on its way arrives now: none takes hours.
    for (const { tab } of this.tills) {
      await (tab.queue as unknown as { inflight: Promise<unknown> | null }).inflight;
      await (tab.core as unknown as { running: Promise<unknown> | null }).running;
    }
    await this.last;
    this.now += ms;
    vi.setSystemTime(this.now);
    await setNow(this.db, real(this.now));
  }

  /** One call after the other: two savepoints cannot cross. */
  private last: Promise<unknown> = Promise.resolve();
  private rpc(call: string, args: unknown[]): Promise<unknown> {
    const mine = this.last.then(() => this.ask(call, args));
    this.last = mine.catch(() => undefined);
    return mine;
  }

  /** What the database refuses takes nothing back but itself. */
  private async ask(call: string, args: unknown[]): Promise<unknown> {
    await this.db.exec("savepoint call");
    try {
      return await value(this.db, call, args);
    } catch (err) {
      await this.db.exec("rollback to savepoint call");
      throw err;
    }
  }

  // -- the routes -----------------------------------------------------------

  private async fetch(till: Till, url: string, init: RequestInit): Promise<Response> {
    if (!till.online) throw new TypeError("Failed to fetch");
    // Now and then a fault of the server, or an answer that is lost after it was stored.
    const luck = this.d.upTo(100);
    if (luck < 5) return refusal(503, "UNAVAILABLE");
    const body = JSON.parse(String(init.body)) as TillEventRequest & RecordSaleRequest;
    const now = new Date(this.now);
    let answer: unknown;
    try {
      if (url === SALES_ENDPOINT) {
        answer = await this.rpc("public.record_sale(p_shop_id => 1::smallint, p_payment_method => $1::public.payment_method, p_items => $2::jsonb, p_sale_id => $3::uuid, p_sold_at => $4::timestamptz, p_device_id => $5::text)", [
          body.payment_method, JSON.stringify(body.items), body.sale_id, correctedTime(body.sold_at, body.sent_at, now), body.device_id,
        ]);
      } else {
        const { waiting, ...event } = body as TillEventRequest;
        if (waiting) await this.rpc("public.till_seen(1::smallint, $1, $2::timestamptz, $3::date[])", [event.device_id, waiting.as_of, waiting.days]);
        if (url === CASH_PREVIEW_ENDPOINT) answer = await this.rpc("public.preview_cash_count($1::jsonb)", [JSON.stringify(event)]);
        else if (url === EVENTS_ENDPOINT) answer = await this.rpc("public.submit_till_event($1::jsonb)", [JSON.stringify({ ...event, actor: "staff" })]);
        if (url === EVENTS_ENDPOINT) this.stored.add(event.event_id);
      }
    } catch (err) {
      this.tell(`refused on ${till.name}: ${(err as Error).message}`);
      return refusal(422, (err as Error).message);
    }
    if (luck < 10) throw new TypeError("Failed to fetch");
    return json(200, answer);
  }

  private async poll(till: Till): Promise<void> {
    if (!till.online) return;
    const { core, clock } = till.tab;
    const started = core.pollStarted();
    const words = new URLSearchParams(core.pollWords(1));
    if (words.has("device")) await this.rpc("public.till_seen(1::smallint, $1, $2::timestamptz, $3::date[], true)", [words.get("device"), words.get("as_of"), words.get("waiting")!.split(",").filter(Boolean)]);
    const snapshot = (await this.rpc("private.closing_info(1::smallint, private.madrid_day(now()), false)", [])) as unknown;
    clock.observe(real(this.now));
    till.info = ClosingInfoSchema.parse(snapshot);
    till.polledAt = this.now;
    core.pollArrived(started, true);
  }

  /** What the tablet does by itself all day. */
  private async sync(till: Till): Promise<void> {
    if (!till.online) return;
    await till.tab.queue.flush({ force: true });
    await till.tab.core.run("force");
    await this.poll(till);
  }

  // -- what people do -------------------------------------------------------

  private async sell(till: Till, pay: Sale["pay"] = this.d.pick(["cash", "cash", "card", "bizum"] as const)): Promise<void> {
    // Nothing happens twice at the same moment.
    await this.tick(1_000);
    const cents = 200 + this.d.upTo(3_000);
    const sale: RecordSaleRequest = {
      sale_id: this.id(), shop_id: 1, payment_method: pay, items: [{ product_id: this.product, grams_sold: 1000, price_per_kg: cents / 100 }],
      sold_at: real(till.tablet.now()), device_id: till.tablet.device,
    };
    this.sales.push({ at: this.now, day: this.today(), cents, pay });
    if (pay === "cash") this.drawer += cents;
    this.tell(`${till.name} sells ${cents} ${pay}${till.online ? "" : ", offline"}`);
    await till.tab.queue.enqueue(sale);
  }

  private async note(till: Till, day: string, cents: number, cancels?: string): Promise<void> {
    const id = this.id();
    this.notes.push({ id, at: this.now, day, cents, by: till, cancels });
    this.tell(`${till.name} notes ${cancels ? "that it takes back " : ""}${cents} for ${day}${till.online ? "" : ", offline"}`);
    const payload = cancels ? { cancels } : cents < 0 ? { direction: "out", reason: "supplier", amount: -cents / 100 } : { direction: "in", reason: "change_added", amount: cents / 100 };
    await till.tab.outbox.submit({ kind: "cash_movement", id, day: this.fault === "payment on today" ? this.today() : day, payload: payload as never, label: { title: "Dinero", detail: "" } });
  }

  private async pay(till: Till): Promise<void> {
    const cents = this.d.chance(0.8) ? -Math.min(this.drawer, 500 + this.d.upTo(4_000)) : 1_000;
    if (cents === 0) return;
    this.drawer += cents;
    if (!this.honest && this.d.chance(0.4)) {
      this.tell(`${cents} in or out, and nobody notes it yet`);
      this.unnoted.push({ day: this.today(), cents });
    } else if (this.counts.some((c) => c.day === this.today() && !this.isVoid(c))) {
      this.tell(`${cents} in or out after the count: for tomorrow`);
      this.tomorrow.push(cents);
    } else await this.note(till, this.today(), cents);
  }

  private async noteWhatWaited(day: string): Promise<void> {
    for (const cents of this.tomorrow.splice(0)) await this.note(this.d.pick(this.tills), day, cents);
  }

  /** What the card terminal, or the phone, says of a day now. */
  private paidBy = (pay: Sale["pay"], day: string) => this.sales.filter((s) => s.pay === pay && s.day === day).reduce((sum, s) => sum + s.cents, 0);

  private contextOf(till: Till, day: string): CashFormContext {
    if (till.info === null) throw new Error("no poll yet");
    return { day: mergedDay(till.info, day, till.tab.outbox.entries(), till.tab.clock.wrongBy(), this.connected(till)), sellsHere: true, scale: false };
  }
  private connected = (till: Till) => till.online && this.now - till.polledAt < MINUTE;

  /** The form filled in by an honest hand, with whatever happens in the shop meanwhile. */
  private async count(till: Till, day: string): Promise<void> {
    const here = () => new Date(till.tablet.now());
    const euros = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
    this.tell(`${till.name} counts ${day}${till.online ? "" : ", offline"}`);
    // The dialog says: what was paid after a count is noted the next day. So nobody counts that drawer anew this evening.
    if (this.tomorrow.length > 0 && this.counts.some((c) => c.day === day && !this.isVoid(c))) return;
    await this.noteWhatWaited(day);
    await this.sync(till);
    const before = this.contextOf(till, day);
    let form: CashDraft = emptyForm(true);
    // Before the first count somebody has to say it, and says what was there.
    const opening = before.day.float.counted_before ? null : (this.openedWith.get(day) ?? 0);
    if (opening !== null) form = sayFigure(form, "opening", euros(opening), here());
    const card = this.d.chance(0.9);
    form = sayFigure(form, "card", card ? euros(this.paidBy("card", day)) : UNKNOWN, here());
    if (this.d.chance(0.2)) form = sayFigure(form, "bizum", euros(this.paidBy("bizum", day)), here());
    // Somebody comes in after the card's total was read; the count may begin before or after.
    const inTheWay = async (p: number) => {
      if (!this.d.chance(p)) return;
      await this.tick(MINUTE);
      await this.sell(this.d.pick(this.tills));
      await this.tick(MINUTE);
    };
    await inTheWay(0.1);
    await this.tick(1_000);
    const inEnvelope = this.envelope.get(day) ?? 0;
    const from = this.now;
    const first = this.drawer + inEnvelope;
    form = sayCounted(form, { total: euros(first) }, here());
    await inTheWay(0.1);
    // What came in between lies on a pile that was counted already, or on one that was not.
    const cents = this.d.chance(0.5) ? first : this.drawer + inEnvelope;
    form = sayCounted(form, { total: euros(cents) }, here());
    const at = this.now;
    await inTheWay(0.15);

    if (till.online && till.tab.outbox.unsent > 0) await this.sync(till);
    await this.preview(till, day, form, { opening, from, at, cents, card });
    if (this.d.chance(0.05)) return this.tell("and leaves it");
    await inTheWay(0.1);

    const left = this.d.chance(0.05) ? null : Math.min(cents, 10_000);
    // A slip that somebody puts right later: more is said to stay than stays.
    const says = left !== null && !this.honest && this.d.chance(0.15) ? left + 5_000 : left;
    this.envelope.set(day, cents - (left ?? cents));
    this.drawer += inEnvelope - (cents - (left ?? cents));
    // Yesterday's drawer, counted this morning: today began with what that leaves.
    const today = this.today();
    if (day !== today) {
      const sold = this.sales.filter((s) => s.pay === "cash" && s.day === today).reduce((sum, s) => sum + s.cents, 0);
      this.openedWith.set(today, this.drawer - sold - this.notes.filter((n) => n.day === today).reduce((sum, n) => sum + n.cents, 0));
    }
    await this.save(till, day, form, says, { opening, from, at, cents, card });
    if (says !== left) this.slips.push({ day, left: left! });
    if (this.d.chance(0.15)) await this.sell(this.d.pick(this.tills));
  }
  private readonly slips: { day: string; left: number }[] = [];

  private payload(till: Till, day: string, form: CashDraft, left: number | null): TillEventPayload<"cash_count"> {
    const context = this.contextOf(till, day);
    const reading = readForm(form, context);
    if (reading.missing.length > 0) throw new Error(`the form still lacks ${reading.missing.join(", ")}`);
    const payload = countPayload(form, reading, form.counted_at!, left === null ? null : left / 100);
    if (this.fault === "bizum as a number" && payload.bizum_by_tickets) {
      delete payload.bizum_by_tickets;
      payload.bizum_total = context.day.tickets.bizum;
    }
    if (this.fault === "opening as a number" && payload.opening_filled) {
      delete payload.opening_filled;
      payload.opening_float = openingOf(context.day.float);
    }
    return payload;
  }

  /** "Ver resultado", as CountForm does it. */
  private async preview(till: Till, day: string, form: CashDraft, c: Pick<Count, "opening" | "from" | "at" | "cents" | "card">): Promise<void> {
    // Some seconds go by, and every tablet with a network has said a word since the count.
    await this.tick(10_000);
    for (const other of this.tills) await this.poll(other);
    const context = this.contextOf(till, day);
    const own = ownSum(readForm(form, context), context.day, this.ownSales(till, context, form.counted_at!));
    const answer = this.fault === "the tablet's own sum" ? null : await till.tab.outbox.previewCount(day, this.payload(till, day, form, null));
    const result = answer && answer.status !== "none" ? answer : this.fault === "the tablet's own sum" ? own : careful(own, "no_connection");
    shownOf(result);
    this.hold(answer ? "preview" : "own sum", { ...c, id: "", day, made: this.now, left: null, by: till }, result, answer === null && this.fault === null);
  }

  private ownSales(till: Till, { day }: CashFormContext, countedAt: string): OwnSales {
    const counted = Date.parse(countedAt);
    const polled = till.polledAt + till.tablet.skew;
    const queue = till.tab.queue.unsentSales();
    const mine = queue.filter((s) => closingDayAt(new Date(Date.parse(s.request.sold_at) + till.tab.clock.wrongBy())) === day.day);
    const [sinceCount, sincePoll] = [till.log.since(1, new Date(counted), queue), till.log.since(1, new Date(polled), queue)];
    const of = (what: "total" | "bizum") =>
      beyondPoll({
        counted, polled, sinceCount: sinceCount[what], sincePoll: sincePoll[what],
        unsent: mine.filter((s) => what === "total" || s.request.payment_method === "bizum").map((s) => ({ at: Date.parse(s.request.sold_at), total: (s.request.items[0] as { price_per_kg: number }).price_per_kg })),
      });
    return { ...of("total"), bizum: of("bizum") };
  }

  private async save(till: Till, day: string, form: CashDraft, left: number | null, c: Pick<Count, "opening" | "from" | "at" | "cents" | "card">): Promise<void> {
    const id = this.id();
    const payload = this.payload(till, day, form, left);
    this.counts.push({ ...c, id, day, made: this.now, left, by: till });
    this.tell(`${till.name} saves ${day}: ${c.cents} counted, says that ${left} stays (${JSON.stringify(payload)})`);
    await till.tab.outbox.submit({ kind: "cash_count", id, day, payload, label: { title: "Contar el dinero", detail: "" } });
  }

  /** "Corregir": the card's total that nobody knew, or the change that was said wrong. */
  private async correct(till: Till): Promise<void> {
    if (!till.online || till.tab.outbox.unsent > 0) return;
    await this.poll(till);
    for (const day of [addDays(this.today(), -1), this.today()]) {
      if (this.connected(till) === false || !till.info?.days.some((d) => d.day === day)) continue;
      const cash = this.contextOf(till, day).day.cash;
      if (cash.status === "none") continue;
      const old = this.counts.find((c) => c.id === cash.count_id)!;
      const slip = this.slips.findIndex((s) => s.day === day && old.left === s.left + 5_000);
      if (cash.card_total !== null && slip < 0) continue;
      let form = formOf(cash, till.tab.clock.wrongBy());
      if (cash.card_total === null) form = sayFigure(form, "card", (this.paidBy("card", day) / 100).toFixed(2).replace(".", ","), new Date(till.tablet.now()));
      // Yesterday's count is gone since: somebody has to say now what was there.
      const opening = readForm(form, this.contextOf(till, day)).opening === undefined ? (this.openedWith.get(day) ?? 0) : old.opening;
      if (opening !== old.opening) form = sayFigure(form, "opening", (opening! / 100).toFixed(2).replace(".", ","), new Date(till.tablet.now()));
      const left = slip < 0 ? old.left : this.slips.splice(slip, 1)[0].left;
      await this.save(till, day, form, left, { opening, from: old.from, at: old.at, cents: old.cents, card: true });
      return;
    }
  }

  private async takeBack(): Promise<void> {
    const day = this.d.pick([this.today(), addDays(this.today(), -1)]);
    const cash = CashResultSchema.parse(await this.rpc("private.cash_result(1::smallint, $1::date)", [day]));
    if (cash.status === "none") return;
    this.tell(`the owner takes back the count of ${day}`);
    await this.rpc("public.void_cash_count($1::uuid)", [cash.count_id]);
    const it = this.counts.find((c) => c.id === cash.count_id)!;
    this.voids.push({ day, at: it.at });
  }
  private readonly voids: { day: string; at: number }[] = [];
  /** Taken back with its versions and those before it, also those still on a tablet. */
  private isVoid = (c: Count) => this.voids.some((v) => v.day === c.day && c.at <= v.at);

  // -- the books, and what is said ------------------------------------------

  /** What the server has, also where the tablet has not heard so. */
  private readonly stored = new Set<string>();
  /** What a note, or a count, that is still on a tablet cannot tell anybody: made after the tablet's last word. */
  private seen = new Map<string, number>();
  private unknowable = (n: { at: number; by: Till; id: string }) => n.at > (this.seen.get(n.by.name) ?? 0) && !this.stored.has(n.id);

  private standing(day: string): Count | null {
    return this.counts.filter((c) => c.day === day && !this.isVoid(c) && !this.unknowable({ at: c.made, by: c.by, id: c.id })).sort((a, b) => a.at - b.at || a.made - b.made).at(-1) ?? null;
  }

  /** Counted less what there should be, by everything that anybody has done; null = nobody can say. */
  truth(c: Pick<Count, "day" | "opening" | "at" | "cents" | "card">): number | null {
    let opening = c.opening;
    if (opening === null) {
      const before = this.standing(addDays(c.day, -1));
      if (before === null || before.left === null) return null;
      opening = before.left + this.sales.filter((s) => s.pay === "cash" && s.day === before.day && s.at > before.at).reduce((sum, s) => sum + s.cents, 0);
    }
    if (!c.card) return null;
    const taken = this.sales.filter((s) => s.pay === "cash" && s.day === c.day && s.at <= c.at).reduce((sum, s) => sum + s.cents, 0);
    const notes = this.notes.filter((n) => n.day === c.day && !this.unknowable(n));
    const moved = notes.filter((n) => !n.cancels && !notes.some((x) => x.cancels === n.id)).reduce((sum, n) => sum + n.cents, 0);
    return c.cents - (opening + taken + moved);
  }

  private hold(where: string, c: Count, result: { status: string; difference: number | null; missing?: readonly string[] }, noneAllowed = false): void {
    this.said[`${where}: ${result.status}`] = (this.said[`${where}: ${result.status}`] ?? 0) + 1;
    if (result.status === "unknown" || result.status === "none") return;
    // A tablet alone may find that the drawer fits; it may never say more than that.
    if (noneAllowed && result.status === "ok") return;
    const truth = this.truth(c);
    const said = Math.round((result.difference ?? Number.NaN) * 100);
    const wrong = noneAllowed ? "nobody could know" : truth === null ? "nobody can say" : said !== truth ? `it is ${truth}` : this.honest && result.status !== "ok" ? "the drawer is right" : null;
    if (wrong) throw new Error(`Seed ${this.seed}. ${where} says ${result.status} ${said} of ${c.day} (count ${c.id.slice(-4)}), but ${wrong}.\n${this.story.join("\n")}`);
  }

  /** Every place that says something of a drawer. */
  async look(days = 3): Promise<void> {
    await this.last;
    const rows = await this.db.query<{ device_id: string; seen_at: Date }>("select device_id, seen_at from public.till_devices where shop_id = 1");
    for (const { device_id, seen_at } of rows.rows) this.seen.set(device_id.slice(5), seen_at.getTime());
    const of = (id: string) => this.counts.find((c) => c.id === id)!;
    for (let n = 0; n < days; n += 1) {
      const day = addDays(this.today(), -n);
      const result: CashResult = CashResultSchema.parse(await this.rpc("private.cash_result(1::smallint, $1::date)", [day]));
      if (result.status === "none") continue;
      const count = of(result.count_id);
      if (this.isVoid(count)) throw new Error(`Seed ${this.seed}. server still has count ${count.id.slice(-4)} of ${day}, which the owner took back.\n${this.story.join("\n")}`);
      this.hold("server", count, result);
    }
    for (const till of this.tills) {
      // Polls come every few seconds: what the other tablet sent this minute is there with the next one.
      if (this.connected(till)) await this.poll(till);
      for (const day of [this.today(), addDays(this.today(), -1)]) {
        if (till.info === null) continue;
        const { cash } = this.contextOf(till, day).day;
        if (cash.status === "none") continue;
        const waits = till.tab.outbox.entries().some((e) => e.id === cash.count_id) || !this.connected(till);
        this.hold(waits ? "tablet, waiting" : "tablet", of(cash.count_id), cash, waits);
      }
    }
  }

  // -- a history ------------------------------------------------------------

  private async step(): Promise<void> {
    const { d } = this;
    const till = d.pick(this.tills);
    const what = d.upTo(100);
    if (what < 48) await this.sell(till);
    else if (what < 58) await this.pay(till);
    else if (what < 66) {
      till.online = !till.online;
      this.tell(`${till.name} ${till.online ? "has a network again" : "loses the network"}`);
    } else if (what < 70) {
      this.tell(`${till.name} starts anew`);
      till.tab.kill();
      till.tab = till.tablet.open();
      // What it showed stays only if the page could be loaded: then it has a network.
      till.online = true;
      await till.tab.core.resume();
      await this.poll(till);
    } else if (what < 78) await this.correct(till);
    else if (what < 81) await this.takeBack();
    else if (what < 84 && !this.honest) {
      const gone = Math.min(this.drawer, 150 + d.upTo(2_000));
      this.drawer -= gone;
      this.tell(`${gone} are gone from the drawer`);
    } else if (what < 90 && this.unnoted.length > 0) {
      const { day, cents } = this.unnoted.shift()!;
      if (day >= addDays(this.today(), -1)) await this.note(till, day, cents);
    } else if (what < 92 && !this.honest) {
      const known = this.notes.filter((n) => n.by === till && !n.cancels && n.day === this.today() && !this.notes.some((x) => x.cancels === n.id));
      if (known.length > 0) await this.note(till, known[0].day, known[0].cents, known[0].id);
    }
    if (d.chance(0.6)) for (const t of this.tills) await this.sync(t);
  }

  async run(days: number): Promise<void> {
    await this.open();
    for (let n = 0; n < days; n += 1) {
      const day = addDays(FIRST_DAY, n);
      const until = START + n * 86_400_000 + (12.5 + this.d.upTo(5)) * 3_600_000; // 20:30 to 00:30
      while (this.now < until) {
        await this.tick((5 + this.d.upTo(120)) * MINUTE);
        await this.step();
        await this.look();
      }
      const evenings = this.d.chance(0.92) ? 1 + (this.d.chance(0.25) ? 1 : 0) : 0;
      for (let i = 0; i < evenings; i += 1) {
        await this.count(this.d.pick(this.tills), day);
        await this.look();
        // Saved on the wrong day, or by mistake; an older one may still be on the other tablet.
        if (this.d.chance(0.1)) await this.takeBack();
        for (let k = this.d.upTo(4); k > 0; k -= 1) {
          await this.tick((1 + this.d.upTo(20)) * MINUTE);
          await this.step();
          await this.look();
        }
      }
      await this.tick(START + (n + 1) * 86_400_000 - this.now);
      // What was paid in the night is noted today, so the day began with it.
      this.openedWith.set(this.today(), this.drawer - this.tomorrow.reduce((sum, cents) => sum + cents, 0));
      await this.noteWhatWaited(this.today());
      // Forgotten in the evening, counted in the morning: perhaps with that morning's money in it.
      if (evenings === 0 && this.d.chance(0.5)) {
        if (this.d.chance(0.5)) await this.sell(this.d.pick(this.tills));
        await this.tick(20 * MINUTE);
        await this.count(this.d.pick(this.tills), day);
        await this.look();
      }
    }
    // At the end everything arrives, whatever it takes.
    this.tell("everything arrives");
    for (const till of this.tills) till.online = true;
    for (let i = 0; i < 40; i += 1) {
      await this.tick(2 * MINUTE);
      for (const till of this.tills) await this.sync(till);
      if (i > 2 && this.tills.every((t) => t.tab.outbox.unsent === 0)) break;
    }
    await this.look(days + 1);
  }
}
