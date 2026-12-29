import type { PGlite } from "@electric-sql/pglite";
import { vi } from "vitest";
import { beyondPoll, careful, openingOf } from "@/lib/closing/cash";
import { countPayload, emptyForm, formOf, ownSum, readForm, sayCounted, sayFigure, sayOthers, shownOf, UNKNOWN, type CashDraft, type CashFormContext, type OwnSales } from "@/lib/closing/cash-form";
import { correctedTime } from "@/lib/closing/clock";
import { closingDayAt } from "@/lib/closing/closing-day";
import type { TillEventPayload, TillEventRequest } from "@/lib/closing/events";
import { mergedDay } from "@/lib/closing/merge";
import { historyLines } from "@/lib/closing/drawer-history";
import { CashDaysSchema, CashResultSchema, ClosingInfoSchema, type CashResult, type ClosingInfo } from "@/lib/closing/types";
import type { RecordSaleRequest } from "@/lib/contracts";
import { ChargedLog } from "@/lib/offline/charged";
import { CASH_PREVIEW_ENDPOINT, EVENTS_ENDPOINT } from "@/lib/offline/outbox";
import { SALES_ENDPOINT } from "@/lib/offline/sale-queue";
import { formatEur } from "@/lib/money";
import { addDays } from "@/lib/time";
import { setNow, value } from "../sql/helpers";
import { json, refusal, Tablet, type Tab } from "./till-world";

/**
 * One shop over several days, selling on its tablets or on its scale: two tablets, which may be replaced, moved to another
 * shop or emptied every night, phones that only look, and the owner's phone; with the real queue and outbox, the real database, and beside them a drawer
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

interface Sale { id: string; at: number; day: string; cents: number; pay: "cash" | "card" | "bizum"; dev: string }
interface Note { id: string; at: number; day: string; cents: number; by: Till; dev: string; cancels?: string }
interface Count {
  id: string; day: string; made: number; from: number; at: number; cents: number; left: number | null; by: Till;
  /** null = filled in. */
  opening: number | null; card: boolean; dev: string;
  /** When the form was begun, and when the card's total and the Bizum were read last. */
  begun: number; read: number;
}
interface Till { name: string; owner?: true; tablet: Tablet; tab: Tab; online: boolean; log: ChargedLog; info: ClosingInfo | null; polledAt: number }

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) } as unknown as Storage;
};
const real = (at: number) => new Date(at).toISOString();

export class DrawerWorld {
  readonly d: ReturnType<typeof dice>;
  readonly shop: 1 | 3;
  /** The second tablet's storage is emptied every night. */
  private readonly emptied: boolean;
  /** The second tablet has no network from the first day to the last. */
  private readonly cutOff: boolean;
  /** People answer often, and often without knowing. */
  private readonly talkative: boolean;
  private owner!: Till;
  private devices = 0;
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
    this.shop = this.d.chance(0.3) ? 3 : 1;
    this.emptied = this.d.chance(0.15);
    this.talkative = this.d.chance(0.35);
    this.cutOff = !this.emptied && this.d.chance(this.talkative ? 0.6 : 0.25);
  }
  private box = (till: Till) => till.tab.core.forShop(this.shop);
  private dev = (till: Till) => till.tablet.device!;

  private id = () => `${String(this.seed % 100_000_000).padStart(8, "0")}-0000-4000-8000-${String(++this.ids).padStart(12, "0")}`;
  private tell = (line: string) => void this.story.push(`${real(this.now).slice(5, 16)}Z ${line}`);
  private today = () => closingDayAt(new Date(this.now));

  async open(): Promise<void> {
    await this.tick(0);
    for (const name of ["A", "B"]) {
      const till = await this.newTill(name);
      this.tills.push(till);
      // Both have worked here before: a tablet that never had a network once is no part of this.
      if (this.shop === 1) await this.sell(till);
      else await this.note(till, this.today(), 0, undefined, 100);
      await this.sync(till);
      await this.sync(till);
    }
    this.owner = await this.newTill("O");
    this.owner.owner = true;
    this.tell(`shop ${this.shop}${this.emptied ? ", B is emptied every night" : ""}${this.cutOff ? ", B has no network for days" : ""}`);
    if (this.cutOff) this.tills[1].online = false;
  }

  private async newTill(name: string): Promise<Till> {
    const till = { name, online: true, info: null, polledAt: 0 } as unknown as Till;
    till.tablet = new Tablet({ fetch: (url, init) => this.fetch(till, url, init) });
    till.tablet.device = `till-${name}${++this.devices}`;
    {
      // A clock that is wrong by more than the two minutes the server leaves alone.
      if (this.d.chance(0.2)) till.tablet.skew = (this.d.chance(0.5) ? -1 : 1) * (5 + this.d.upTo(120)) * MINUTE;
      till.log = new ChargedLog(((s) => () => s)(memory()), till.tablet.now);
      till.tablet.onSent = (sale) => till.log.add(sale.request);
      till.tab = till.tablet.open();
      await till.tab.core.resume();
      await this.poll(till);
    }
    return till;
  }

  /** The second tablet begins the day as another one: a new one, its storage emptied, or the old one gone to the next shop. */
  private async exchange(): Promise<void> {
    const old = this.tills[1];
    await this.sync(old);
    // Only one that has sent everything, and said so: what goes with it nobody knows.
    if (!old.online || this.box(old).unsent > 0 || old.polledAt !== this.now) return;
    old.tab.kill();
    this.tills[1] = await this.newTill("B");
    if (this.d.chance(0.3)) await this.rpc("public.till_seen(2::smallint, $1, now(), '{}')", [this.dev(old)]);
    this.tell(`${this.dev(old)} is gone, ${this.dev(this.tills[1])} takes its place`);
  }

  close(): void {
    for (const till of [...this.tills, this.owner].filter(Boolean)) for (const tab of [...till.tablet.tabs]) tab.kill();
  }

  private async tick(ms: number): Promise<void> {
    // A request that is on its way arrives now: none takes hours.
    for (const { tab } of [...this.tills, this.owner].filter(Boolean)) {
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
      const answer = await value(this.db, call, args);
      // Every request is a transaction of its own, and ends here.
      await this.db.exec("set constraints all immediate; set constraints all deferred");
      return answer;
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
        answer = await this.rpc(`public.record_sale(p_shop_id => ${this.shop}::smallint, p_payment_method => $1::public.payment_method, p_items => $2::jsonb, p_sale_id => $3::uuid, p_sold_at => $4::timestamptz, p_device_id => $5::text)`, [
          body.payment_method, JSON.stringify(body.items), body.sale_id, correctedTime(body.sold_at, body.sent_at, now), body.device_id,
        ]);
        this.stored.set(body.sale_id, this.now);
      } else {
        const { waiting, ...event } = body as TillEventRequest;
        if (waiting) await this.rpc(`public.till_seen(${this.shop}::smallint, $1, $2::timestamptz, $3::date[])`, [event.device_id, waiting.as_of, waiting.days]);
        if (url === CASH_PREVIEW_ENDPOINT) {
          answer = await this.rpc("public.note_cash_preview($1::jsonb)", [JSON.stringify({ ...event, actor: till.owner ? "owner" : "staff" })]);
          if (!till.owner) this.worked(event.day, answer, true);
        }
        else if (url === EVENTS_ENDPOINT) {
          answer = await this.rpc("public.submit_till_event($1::jsonb)", [JSON.stringify({ ...event, actor: till.owner ? "owner" : "staff" })]);
          if (event.kind === "cash_count") this.worked(event.day, (answer as { result: unknown }).result);
        }
        if (url === EVENTS_ENDPOINT) {
          if (!this.stored.has(event.event_id) && this.given.has(event.event_id)) {
            await this.look2();
            await this.heard(event.event_id);
          }
          this.stored.set(event.event_id, this.now);
        }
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
    const words = new URLSearchParams(core.pollWords(this.shop));
    if (words.has("device")) await this.rpc(`public.till_seen(${this.shop}::smallint, $1, $2::timestamptz, $3::date[])`, [words.get("device"), words.get("as_of"), words.get("waiting")!.split(",").filter(Boolean)]);
    const snapshot = (await this.rpc(`private.closing_info(${this.shop}::smallint, private.madrid_day(now()), false)`, [])) as unknown;
    // Staff see nothing of what stood there before.
    if (/history|verdict/.test(JSON.stringify(snapshot))) this.fail("a tablet is told what a drawer once came to");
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
    // Nobody is served on a scale whose total of the day has been taken.
    if (this.shop === 3 && this.totals.has(this.today())) return;
    // Nothing happens twice at the same moment.
    await this.tick(1_000);
    const cents = 200 + this.d.upTo(3_000);
    const sale: RecordSaleRequest = {
      sale_id: this.id(), shop_id: 1, payment_method: pay, items: [{ product_id: this.product, grams_sold: 1000, price_per_kg: cents / 100 }],
      sold_at: real(till.tablet.now()), device_id: till.tablet.device,
    };
    this.sales.push({ id: sale.sale_id, at: this.now, day: this.today(), cents, pay, dev: this.shop === 3 ? "scale" : this.dev(till) });
    if (pay === "cash") this.drawer += cents;
    if (this.shop === 3) return this.tell(`the scale sells ${cents} ${pay}`);
    this.tell(`${till.name} sells ${cents} ${pay}${till.online ? "" : ", offline"}`);
    await till.tab.queue.enqueue(sale);
  }

  private async note(till: Till, day: string, cents: number, cancels?: string, putIn = 0): Promise<void> {
    // The first word of a tablet in a shop on its scale: a coin put in.
    cents += putIn;
    this.drawer += putIn;
    await this.tick(1_000);
    const id = this.id();
    this.notes.push({ id, at: this.now, day, cents, by: till, dev: this.dev(till), cancels });
    this.tell(`${till.name} notes ${cancels ? "that it takes back " : ""}${cents} for ${day}${till.online ? "" : ", offline"}`);
    const payload = cancels ? { cancels } : cents < 0 ? { direction: "out", reason: "supplier", amount: -cents / 100 } : { direction: "in", reason: "change_added", amount: cents / 100 };
    await this.box(till).submit({ kind: "cash_movement", id, day: this.fault === "payment on today" ? this.today() : day, payload: payload as never, label: { title: "Dinero", detail: "" } });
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
    return { day: mergedDay(till.info, day, this.box(till).entries(), till.tab.clock.wrongBy(), this.connected(till)), sellsHere: this.shop === 1, scale: this.shop === 3 };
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
    if (this.shop === 3) await this.typeTotal(till, day);
    await this.sync(till);
    const begun = this.now;
    const before = this.contextOf(till, day);
    this.saidNow = null;
    let form: CashDraft = emptyForm(true);
    // Before the first count somebody has to say it, and says what was there.
    const opening = before.day.float.counted_before ? null : (this.openedWith.get(day) ?? 0);
    if (opening !== null) form = sayFigure(form, "opening", euros(opening), here());
    const card = this.d.chance(this.talkative ? 0.6 : 0.9);
    form = sayFigure(form, "card", card ? euros(this.paidBy("card", day)) : UNKNOWN, here());
    if (this.shop === 3 || this.d.chance(0.2)) form = sayFigure(form, "bizum", euros(this.paidBy("bizum", day)), here());
    // Somebody comes in after the card's total was read; the count may begin before or after.
    const inTheWay = async (p: number) => {
      // On a scale the day's total is taken when the last customer has gone.
      if (this.shop === 3 || !this.d.chance(p)) return;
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

    if (till.online && this.box(till).unsent > 0) await this.sync(till);
    form = await this.preview(till, day, form, { opening, from, at, cents, card, begun, read: begun });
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
    await this.save(till, day, form, says, { opening, from, at, cents, card, begun, read: begun });
    if (says !== left) this.slips.push({ day, left: left! });
    if (this.shop === 1 && this.d.chance(0.15)) await this.sell(this.d.pick(this.tills));
  }

  private readonly totals = new Set<string>();
  private async typeTotal(till: Till, day: string): Promise<void> {
    if (this.totals.has(day)) return;
    this.totals.add(day);
    const cents = this.sales.filter((s) => s.day === day).reduce((sum, s) => sum + s.cents, 0);
    const answers = { skipped_day: "only_today", includes_previous: "only_today", repeat: "yes_today", much_higher: "yes", much_lower: "yes", scale_missing: "gone", unexplained: "accept" } as const;
    const id = this.id();
    this.totalsBy.push({ id, at: this.now, dev: this.dev(till) });
    await this.box(till).submit({ kind: "scale_sales", id, day, payload: { day_from: day, scales: [cents === 0 ? { scale_no: 1, unused: true } : { scale_no: 1, printed_total: cents / 100, was_reset: true }], answers } as never, label: { title: "Total", detail: "" } });
    this.tell(`${till.name} types the scale's total of ${day}: ${cents}`);
  }
  private readonly totalsBy: { id: string; at: number; dev: string }[] = [];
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
  private async preview(till: Till, day: string, form: CashDraft, c: Pick<Count, "opening" | "from" | "at" | "cents" | "card" | "begun" | "read">): Promise<CashDraft> {
    // Some seconds go by, and every tablet with a network has said a word since the count.
    await this.tick(10_000);
    for (const other of this.tills) await this.poll(other);
    const context = this.contextOf(till, day);
    const own = ownSum(readForm(form, context), context.day, this.ownSales(till, context, form.counted_at!));
    const ask = async (form: CashDraft): Promise<CashResult | null> => (this.fault === "the tablet's own sum" ? null : ((await this.box(till).previewCount(day, this.payload(till, day, form, null)))?.result ?? null));
    let answer = await ask(form);
    let supposed: (typeof this.words)[number] | null = null;
    // "¿Se ha usado después?", as it was.
    if (answer && answer.status !== "none" && answer.asked && answer.missing.join() === "silent_tablet") {
      await this.hear();
      const worked = (dev: string) => this.done.some((x) => x.dev === dev && this.stored.has(x.id) && x.at <= c.at);
      if (![...this.seen].some(([dev, at]) => at < c.at && dev !== this.dev(till) && worked(dev) && !this.settled(dev) && !this.ownersWord(dev, c.at))) this.fail(`preview of ${day} asks about a tablet of which somebody has said "No", or the owner anything`);
      const used = this.sayOf(this.usedAfter(Date.parse(answer.asked.since), this.dev(till), c.at));
      this.saidNow = { at: this.now, used };
      this.count1(`asked: ${used ? "used" : "not used"}`);
      this.tell(`the other tablet since ${answer.asked.since}: ${used ? "used" : "not used"}`);
      form = sayOthers(form, used, new Date(till.tablet.now()));
      // Not saved yet, and maybe never: it holds for this answer only.
      supposed = { devs: this.unheard({ day, at: c.at }, this.dev(till)), at: this.now, used, owner: till.owner === true, countAt: c.at };
      this.words.push(supposed);
      const then = await ask(form);
      if (then && then.status !== "none" && !used && then.asked) this.fail(`preview of ${day} still waits for a tablet after the answer`);
      answer = then;
    }
    const result = answer && answer.status !== "none" ? answer : this.fault === "the tablet's own sum" ? own : careful(own, "no_connection");
    shownOf(result);
    this.hold(answer ? "preview" : "own sum", { ...c, id: "", day, made: this.now, left: null, by: till, dev: this.dev(till) }, result, answer === null && this.fault !== "the tablet's own sum");
    if (supposed) this.words.splice(this.words.indexOf(supposed), 1);
    return form;
  }

  /** The answer in the form that is about to be saved. */
  private saidNow: { at: number; used: boolean } | null = null;
  /** Somebody who does not know says something. */
  private sayOf = (used: boolean) => (!this.honest && this.d.chance(this.talkative ? 0.5 : 0.25) ? !used : used);

  /**
   * "¿Se ha usado después?" answered once more: by the owner on his screen, or by whoever stands at a till, from what it shows
   * now, which may be old; at once, or when it has a network again.
   */
  private async answerAgain(ownerOn?: string): Promise<void> {
    const day = ownerOn ?? this.d.pick([this.today(), addDays(this.today(), -1)]);
    if (ownerOn || this.d.chance(0.4)) {
      const cash = CashResultSchema.parse(await this.rpc(`private.cash_result(${this.shop}::smallint, $1::date)`, [day]));
      if (cash.status === "none" || !(cash.silent || cash.answered)) return;
      const c = this.counts.find((x) => x.id === cash.count_id)!;
      await this.hear();
      const used = this.sayOf(this.usedAfter(Date.parse((cash.silent ?? cash.answered)!.since), this.dev(c.by), c.at));
      this.tell(`the owner says of ${day}: ${used ? "used" : "not used"}`);
      this.count1(`the owner's word: ${used ? "used" : "not used"}`);
      this.words.push({ devs: this.unheard(c, this.dev(c.by)), at: this.now, used, owner: true, countAt: c.at });
      return void (await this.rpc("public.answer_silent_tablet($1::uuid, $2)", [c.id, used ? "used" : "unused"]));
    }
    const till = this.d.pick([...this.tills, this.owner]);
    if (!till.info?.days.some((d) => d.day === day)) return;
    const { cash } = this.contextOf(till, day).day;
    if (cash.status === "none" || !(cash.silent || cash.answered)) return;
    const old = this.counts.find((c) => c.id === cash.count_id);
    if (!old || this.isVoid(old)) return;
    await this.hear();
    const used = this.sayOf(this.usedAfter(Date.parse((cash.silent ?? cash.answered)!.since), this.dev(till), old.at));
    const form = sayOthers(formOf(cash, till.tab.clock.wrongBy()), used, new Date(till.tablet.now()));
    if (readForm(form, this.contextOf(till, day)).missing.length > 0) return;
    this.tell(`${till.name} says of ${day}: ${used ? "used" : "not used"}`);
    this.count1(`the till's word: ${used ? "used" : "not used"}`);
    this.saidNow = { at: this.now, used };
    await this.save(till, day, form, old.left, { opening: old.opening, from: old.from, at: old.at, cents: old.cents, card: old.card, begun: old.begun, read: old.read });
  }

  /**
   * Whoever stands at a till sends the request himself: the count as it is stored, with an answer nobody asked for and an hour
   * of his choice; or an entry once more that is there already.
   */
  private async postAnswer(): Promise<void> {
    const old = this.d.pick(this.counts.filter((c) => this.stored.has(c.id) && !this.isVoid(c) && c.day >= addDays(this.today(), -1)).slice(-3));
    if (!old) return;
    const [event] = (await this.db.query<{ payload: Record<string, unknown>; device_id: string; wrong: number }>("select payload, device_id, (extract(epoch from clock_offset) * 1000)::float8 as wrong from public.till_events where event_id = $1", [old.id])).rows;
    if (this.d.chance(0.2)) {
      this.tell(`the count ${old.id.slice(-4)} is sent once more`);
      const { duplicate } = (await this.rpc("public.submit_till_event($1::jsonb)", [JSON.stringify({ event_id: old.id, kind: "cash_count", shop_id: this.shop, day: old.day, occurred_at: real(this.now), sent_at: real(this.now), actor: "staff", payload: event.payload })])) as { duplicate: boolean };
      return duplicate ? undefined : this.fail("an entry is stored twice");
    }
    await this.hear();
    const id = this.id();
    // The hours in it are of that tablet's clock.
    const there = (at: number) => real(at - event.wrong);
    const used = this.d.chance(0.5);
    const at = this.now - (this.d.chance(0.5) ? 0 : this.d.upTo(20 * 60)) * MINUTE;
    // To the server that hour may be what was said then already.
    if (this.words.some((w) => Math.abs(w.at - at) < 4 * MINUTE)) return;
    this.tell(`somebody posts of ${old.day}: ${used ? "used" : "not used"}, said at ${real(at).slice(5, 16)}`);
    // Too late for that day, or its count was taken back: refused, and nothing is said.
    const taken = await this.rpc("public.submit_till_event($1::jsonb)", [JSON.stringify({ event_id: id, kind: "cash_count", shop_id: this.shop, day: old.day, occurred_at: there(this.now), sent_at: there(this.now), unsent_sales: 0, device_id: event.device_id, actor: "staff", payload: { ...event.payload, corrects: old.id, others_used: used, others_at: there(at) } })]).then(() => true, () => false);
    if (!taken) return this.tell("and it is refused");
    this.count1("posted by hand");
    this.counts.push({ ...old, id, made: this.now, by: this.tills[0] });
    this.words.push({ devs: this.unheard(old, old.dev), at, used, owner: false, countAt: old.at });
    this.stored.set(id, this.now);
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

  private async save(till: Till, day: string, form: CashDraft, left: number | null, c: Pick<Count, "opening" | "from" | "at" | "cents" | "card" | "begun" | "read">): Promise<void> {
    const id = this.id();
    const payload = this.payload(till, day, form, left);
    if (this.saidNow) this.given.set(id, { ...this.saidNow, owner: till.owner === true, count: { day, at: c.at }, but: this.dev(till) });
    this.saidNow = null;
    this.counts.push({ ...c, id, day, made: this.now, left, by: till, dev: this.dev(till) });
    this.tell(`${till.name} saves ${day}: ${c.cents} counted, says that ${left} stays (${JSON.stringify(payload)})`);
    await this.box(till).submit({ kind: "cash_count", id, day, payload, label: { title: "Contar el dinero", detail: "" } });
  }

  /** "Corregir": the card's total that nobody knew, or the change that was said wrong. */
  private async correct(till: Till): Promise<void> {
    if (!till.online || this.box(till).unsent > 0) return;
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
      const silent = async () => {
        const now = CashResultSchema.parse(await this.rpc(`private.cash_result(${this.shop}::smallint, $1::date)`, [day]));
        return now.status !== "none" && now.missing.includes("silent_tablet");
      };
      // The form is open, and meanwhile the owner answers on his phone.
      if (this.d.chance(this.talkative ? 0.6 : 0.2)) {
        await this.tick(MINUTE);
        await this.answerAgain(day);
      }
      const before = await silent();
      await this.save(till, day, form, left, { opening, from: old.from, at: old.at, cents: old.cents, card: true, begun: old.begun, read: this.now });
      await this.sync(till);
      // Decision 82.
      if (!before && (await silent())) this.fail(`a figure added to ${day} brings back a silent tablet`);
      return;
    }
  }

  private async takeBack(): Promise<void> {
    const day = this.d.pick([this.today(), addDays(this.today(), -1)]);
    const cash = CashResultSchema.parse(await this.rpc(`private.cash_result(${this.shop}::smallint, $1::date)`, [day]));
    if (cash.status === "none") return;
    this.tell(`the owner takes back the count of ${day}`);
    await this.rpc("public.void_cash_count($1::uuid)", [cash.count_id]);
    const it = this.counts.find((c) => c.id === cash.count_id)!;
    this.voids.push({ day, at: it.at });
  }
  private readonly voids: { day: string; at: number }[] = [];
  /** Taken back with its versions and those before it, also those still on a tablet. */
  private isVoid = (c: Count) => this.voids.some((v) => v.day === c.day && c.at <= v.at);

  /** Every place where a tablet did something, and which: after its last word nobody knows of it. */
  private get done() {
    return [...this.sales, ...this.notes, ...this.totalsBy, ...this.counts.filter((c) => !c.by.owner).map((c) => ({ id: c.id, at: c.made, dev: c.dev }))];
  }
  /** Whether one of the tablets that do not answer did anything after that hour. */
  private usedAfter(since: number, but: string, countedAt: number): boolean {
    const silent = new Set([...this.seen].filter(([dev, at]) => at < countedAt && dev !== but).map(([dev]) => dev));
    return this.done.some((x) => x.at > since && silent.has(x.dev));
  }
  /** What was said of the tablets that did not answer, once the server has it: of which, by whom, at which count. */
  private readonly words: { devs: ReadonlySet<string>; at: number; used: boolean; owner: boolean; countAt: number }[] = [];
  /** An answer given in a form, until its entry has arrived. */
  private readonly given = new Map<string, { at: number; used: boolean; owner: boolean; count: Pick<Count, "day" | "at">; but: string }>();
  /** The tablets a count has heard nothing of: they worked here in the seven days before it, as far as the server knows. */
  private unheard(c: Pick<Count, "day" | "at">, but: string): Set<string> {
    const from = Date.parse(`${addDays(c.day, -7)}T05:00:00Z`);
    return new Set([...this.seen].filter(([dev, at]) => at < c.at && dev !== but && this.done.some((x) => x.dev === dev && this.stored.has(x.id) && x.at >= from && x.at <= c.at)).map(([dev]) => dev));
  }
  private async heard(id: string): Promise<void> {
    const word = this.given.get(id);
    if (!word) return;
    this.given.delete(id);
    const late = (dev: string) => word.owner && this.done.some((x) => x.dev === dev && (this.stored.get(x.id) ?? 0) > word.at);
    this.words.push({ devs: new Set([...this.unheard(word.count, word.but)].filter((dev) => !late(dev))), at: word.at, used: word.used, owner: word.owner, countAt: word.count.at });
  }
  private holds = (dev: string, w: { at: number; used: boolean; owner: boolean } | undefined): boolean =>
    w !== undefined && w.at >= (this.seen.get(dev) ?? 0) && ((w.owner && w.used) || !this.done.some((x) => x.dev === dev && (this.stored.get(x.id) ?? 0) > w.at));
  /** Decision 93: what the owner said of the very count, else his last word about the tablet, until the tablet itself says something. */
  private ownersWord(dev: string, countAt?: number): "used" | "not used" | null {
    const about = this.words.filter((w) => w.owner && w.devs.has(dev)).sort((a, b) => a.at - b.at);
    const word = [about.filter((w) => w.countAt === countAt).at(-1), about.at(-1)].find((w) => this.holds(dev, w));
    return word ? (word.used ? "used" : "not used") : null;
  }
  /** Somebody has said "No" and it holds: the owner, or where he has said nothing the shop with its last word. */
  private settled(dev: string, countAt?: number): boolean {
    const his = this.ownersWord(dev, countAt);
    if (his) return his === "not used";
    const last = this.words.filter((w) => !w.owner && w.devs.has(dev)).sort((a, b) => a.at - b.at).at(-1);
    return last !== undefined && !last.used && this.holds(dev, last);
  }
  /** No action of the shop removes or softens what rests on the owner's answer: neither the verdict after his "No", nor that there is none after his "Sí". */
  private keepsHisWord(c: Count, missing: readonly string[]): void {
    const his = [...this.unheard(c, c.dev)].map((dev) => this.ownersWord(dev, c.at));
    if (his.length === 0 || his.every((word) => word === null)) return;
    const waits = missing.includes("silent_tablet");
    if (his.includes("used")) {
      this.count1("rests on the owner's «Sí»");
      if (!waits) this.fail(`${c.day} has a verdict, though the owner said that the other tablet was used`);
    } else if (his.every((word) => word === "not used")) {
      this.count1("rests on the owner's «No»");
      if (waits) this.fail(`${c.day} has no verdict any more, though the owner said that the other tablet was not used`);
    }
  }
  private count1 = (what: string) => void (this.said[what] = (this.said[what] ?? 0) + 1);
  private fail(what: string): never {
    throw new Error(`Seed ${this.seed}. ${what}.\n${this.story.join("\n")}`);
  }
  private async hear(): Promise<void> {
    await this.last;
    await this.look2();
  }
  /** The last word of each tablet. */
  private async look2(): Promise<void> {
    const rows = await this.db.query<{ device_id: string; seen_at: Date }>("select device_id, seen_at from public.till_devices where shop_id = $1", [this.shop]);
    for (const { device_id, seen_at } of rows.rows) this.seen.set(device_id, seen_at.getTime());
  }

  // -- the books, and what is said ------------------------------------------

  /** What the server has, also where the tablet has not heard so. */
  private readonly stored = new Map<string, number>();
  /** What a note, or a count, that is still on a tablet cannot tell anybody: made after the tablet's last word. */
  private seen = new Map<string, number>();
  private unknowable = (n: { at: number; dev: string; id: string }) => n.at > (this.seen.get(n.dev) ?? 0) && !this.stored.has(n.id);
  /**
   * Decision 84: only a tablet that is known to have worked here in the last seven days is asked about, and once. What another
   * one did without a network, or one after a true "No", and has said nothing of, nobody can miss.
   */
  private unmissed(x: { id: string; at: number; dev: string }, c: Pick<Count, "day" | "at">): boolean {
    if (!this.unknowable(x)) return false;
    if (this.settled(x.dev, c.at)) return true;
    const from = Date.parse(`${addDays(c.day, -7)}T05:00:00Z`);
    return !this.done.some((y) => y.dev === x.dev && this.stored.has(y.id) && y.at >= from && y.at <= c.at);
  }

  private standing(day: string): Count | null {
    return this.counts.filter((c) => c.day === day && !this.isVoid(c) && !this.unknowable({ at: c.made, dev: c.dev, id: c.id })).sort((a, b) => a.at - b.at || a.made - b.made).at(-1) ?? null;
  }

  /** Counted less what there should be, by everything that anybody has done; null = nobody can say. */
  truth(c: Pick<Count, "day" | "opening" | "at" | "cents" | "card">, missed = true): number | null {
    const known = (s: Sale) => !missed || s.dev === "scale" || !this.unmissed(s, c);
    let opening = c.opening;
    if (opening === null) {
      const before = this.standing(addDays(c.day, -1));
      if (before === null || before.left === null) return null;
      opening = before.left + this.sales.filter((s) => s.pay === "cash" && s.day === before.day && s.at > before.at && known(s)).reduce((sum, s) => sum + s.cents, 0);
    }
    if (!c.card) return null;
    const taken = this.sales.filter((s) => s.pay === "cash" && s.day === c.day && s.at <= c.at && known(s)).reduce((sum, s) => sum + s.cents, 0);
    const notes = this.notes.filter((n) => n.day === c.day && (!missed || !this.unknowable(n)));
    const moved = notes.filter((n) => !n.cancels && !notes.some((x) => x.cancels === n.id)).reduce((sum, n) => sum + n.cents, 0);
    return c.cents - (opening + taken + moved);
  }

  /** Decision 98: every shortage and surplus the server has worked out, saved or only shown to the shop. */
  private readonly once: { day: string; preview: boolean; status: string; difference: number }[] = [];
  private worked(day: string, answer: unknown, preview = false): void {
    const { status, difference } = answer as { status: string; difference: number | null };
    if (status === "short" || status === "over") this.once.push({ day, preview, status, difference: Number(difference) });
  }
  /** What the owner reads of each evening: all of it, and last what stands now. */
  private async allIsKept(days: number): Promise<void> {
    const evenings = CashDaysSchema.parse(await this.rpc(`public.cash_days(${this.shop}::smallint, $1::date, $2::date)`, [addDays(this.today(), 1 - days), this.today()]));
    for (const { day, history, ...cash } of evenings) {
      for (const x of this.once.filter((o) => o.day === day)) {
        this.count1("kept");
        if (!history.some((h) => h.preview === x.preview && h.status === x.status && h.difference === x.difference)) this.fail(`the owner does not see that ${day} was ${x.status} ${x.difference}${x.preview ? " before it was saved" : ""}`);
      }
      const saved = history.filter((h) => !h.preview);
      const last = saved.at(-1);
      if (last && (last.status !== cash.status || last.difference !== (cash.status === "none" ? null : cash.difference))) this.fail(`the last line of ${day} is ${last.status} ${last.difference}, and it stands at ${cash.status}`);
      if (saved.some((h) => h.cause === "other" || h.cause === "before")) this.fail(`what changed ${day} was not noted when it happened`);
      if (saved.some((h, i) => i > 0 && h.status === saved[i - 1].status && h.difference === saved[i - 1].difference && (h.difference !== null || JSON.stringify(h.figures) === JSON.stringify(saved[i - 1].figures)))) this.fail(`${day} says the same twice`);
      const lines = historyLines(history, day);
      const worst = Math.min(0, ...saved.filter((h) => h.status === "short").map((h) => h.difference!));
      if (worst < 0 && !lines.some((l) => l.includes(`faltaban ${formatEur(-worst)}`))) this.fail(`${day}: the words leave out the shortage of ${worst}`);
    }
  }

  private hold(where: string, c: Count, result: { status: string; difference: number | null; missing?: readonly string[] }, noneAllowed = false): void {
    this.said[`${where}: ${result.status}`] = (this.said[`${where}: ${result.status}`] ?? 0) + 1;
    if (result.status === "unknown" || result.status === "none") return;
    // A tablet alone may find that the drawer fits; it may never say more than that.
    if (noneAllowed && result.status === "ok") return;
    const truth = this.truth(c);
    const said = Math.round((result.difference ?? Number.NaN) * 100);
    // Decision 82: a figure read later does not wait for a tablet that is off by then. A payment of after the count that only it
    // has is in the figure and not in the takings, until it says a word: "over", never "short".
    const late = this.sales.filter((s) => s.pay !== "cash" && s.day === c.day && s.at <= Math.max(c.read, c.at) && s.dev !== "scale" && (s.at > c.at ? this.unknowable(s) : this.unmissed(s, c))).reduce((sum, s) => sum + s.cents, 0);
    const excused = truth !== null && ((late > 0 && said > truth && said <= truth + late) || (said === truth && truth !== this.truth(c, false)));
    if (excused) return this.count1(`nobody could miss it: ${result.status}`);
    const wrong = noneAllowed ? "nobody could know" : truth === null ? "nobody can say" : said !== truth ? `it is ${truth}` : this.honest && result.status !== "ok" ? "the drawer is right" : null;
    if (wrong) throw new Error(`Seed ${this.seed}. ${where} says ${result.status} ${said} of ${c.day} (count ${c.id.slice(-4)}), but ${wrong}. ${JSON.stringify(result)}\n${this.story.join("\n")}`);
  }

  /** Every place that says something of a drawer. */
  async look(days = 3): Promise<void> {
    await this.hear();
    const of = (id: string) => this.counts.find((c) => c.id === id)!;
    for (let n = 0; n < days; n += 1) {
      const day = addDays(this.today(), -n);
      const result: CashResult = CashResultSchema.parse(await this.rpc(`private.cash_result(${this.shop}::smallint, $1::date)`, [day]));
      if (result.status === "none") continue;
      this.worked(day, result);
      const count = of(result.count_id);
      if (this.isVoid(count)) throw new Error(`Seed ${this.seed}. server still has count ${count.id.slice(-4)} of ${day}, which the owner took back.\n${this.story.join("\n")}`);
      this.hold("server", count, result);
      this.keepsHisWord(count, result.missing);
    }
    for (const till of this.tills) {
      // Polls come every few seconds: what the other tablet sent this minute is there with the next one.
      if (this.connected(till)) await this.poll(till);
      for (const day of [this.today(), addDays(this.today(), -1)]) {
        if (till.info === null) continue;
        const { cash } = this.contextOf(till, day).day;
        if (cash.status === "none") continue;
        const waits = this.box(till).entries().some((e) => e.id === cash.count_id) || !this.connected(till);
        this.hold(waits ? "tablet, waiting" : "tablet", of(cash.count_id), cash, waits);
      }
    }
    await this.allIsKept(days);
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
      if (this.cutOff) this.tills[1].online = false;
    } else if (what < 70) {
      this.tell(`${till.name} starts anew`);
      till.tab.kill();
      till.tab = till.tablet.open();
      // What it showed stays only if the page could be loaded: then it has a network.
      till.online = !(this.cutOff && till === this.tills[1]);
      await till.tab.core.resume();
      await this.poll(till);
    } else if (what < 78) await this.correct(d.chance(0.5) ? this.owner : till);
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
    else if (what >= 92 && this.d.chance(0.8)) await this.answerAgain();
    // A phone opens the till, looks, and is not seen again.
    if (d.chance(0.05)) await this.rpc(`public.till_seen(${this.shop}::smallint, $1, now(), '{}')`, [`phone-${++this.devices}`]);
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
        // Answers put right, and figures added in between, by whoever and from wherever.
        for (let k = this.talkative ? 2 + this.d.upTo(6) : this.d.chance(0.5) ? this.d.upTo(3) : 0; k > 0; k -= 1) {
          await this.tick((1 + this.d.upTo(10)) * MINUTE);
          if (this.d.chance(0.25)) await this.postAnswer();
          else if (this.d.chance(0.7)) await this.answerAgain();
          else await this.correct(this.d.pick([...this.tills, this.owner]));
          await this.look();
        }
        // Saved on the wrong day, or by mistake; an older one may still be on the other tablet.
        if (this.d.chance(0.1)) await this.takeBack();
        for (let k = this.d.upTo(4); k > 0; k -= 1) {
          await this.tick((1 + this.d.upTo(20)) * MINUTE);
          await this.step();
          await this.look();
        }
      }
      await this.tick(START + (n + 1) * 86_400_000 - this.now);
      if (this.emptied || this.d.chance(0.12)) await this.exchange();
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
    await this.settle(days + 1);
  }

  /** The other side: when everything is there, the result is there, at the latest after one answer. */
  private async settle(days: number): Promise<void> {
    // What the server refused is looked at and given up.
    for (const till of [...this.tills, this.owner]) {
      for (const e of [...this.box(till).entries()].filter((e) => e.state === "refused" || e.state === "question")) {
        await this.box(till).remove(e.id);
        for (const list of [this.notes, this.counts] as { id: string }[][]) list.splice(0, list.length, ...list.filter((x) => x.id !== e.id));
        this.tell(`given up: ${e.event.kind} ${e.id.slice(-4)}, ${e.refusal?.code ?? e.question?.question}`);
      }
      await this.tick(1_000);
      await this.sync(till);
      await this.sync(till);
    }
    for (const till of this.tills) if (this.box(till).unsent > 0 || till.polledAt !== this.now) await this.sync(till);
    await this.hear();
    const read = async (day: string) => CashResultSchema.parse(await this.rpc(`private.cash_result(${this.shop}::smallint, $1::date)`, [day]));
    for (let n = 0; n < days; n += 1) {
      const day = addDays(this.today(), -n);
      let result = await read(day);
      if (result.status === "none") {
        if (this.standing(day) !== null) this.fail(`the count of ${day} is gone`);
        continue;
      }
      if (result.missing.includes("silent_tablet")) {
        this.count1("the owner is asked");
        await this.rpc("public.answer_silent_tablet($1::uuid, 'retired')", [result.count_id]);
        result = await read(day);
        if (result.status === "none") continue;
      }
      const { count_id, missing } = result;
      const c = this.counts.find((c) => c.id === count_id)!;
      this.hold("at the end", c, result);
      const left = missing.filter((m) => !this.reasonFor(m, c));
      if (left.length > 0) this.fail(`at the end ${day} still lacks ${left.join(", ")}, and everything is there`);
    }
  }

  private inDoubt(c: Count): boolean {
    const next = Date.parse(`${addDays(c.day, 1)}T05:00:00Z`);
    const between = this.sales.some((s) => s.at > c.begun && s.at <= c.at);
    return between || (c.at >= next && (this.shop === 3 || this.sales.some((s) => s.pay === "cash" && s.at >= next && s.at <= c.at) || this.notes.some((x) => x.day > c.day && x.at <= c.at)));
  }

  /** Whether there is a reason in the shop, and not in the app, why that is missing. */
  private reasonFor(missing: string, c: Count): boolean {
    const before = this.standing(addDays(c.day, -1));
    switch (missing) {
      case "card":
        return !c.card;
      case "takings":
        return this.shop === 1 && !this.sales.some((s) => s.day === c.day);
      case "sold_meanwhile":
      case "counted_late":
        return this.inDoubt(c);
      case "opening_float":
      case "previous_count":
        return before === null || before.left === null || this.inDoubt(before);
      default:
        return false;
    }
  }
}
