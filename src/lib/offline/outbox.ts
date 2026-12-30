import { requestJson, type FetchLike } from "@/lib/client/request";
import { closingDayAt } from "@/lib/closing/closing-day";
import {
  classifyEventAnswer,
  dependsOn,
  QuestionSchema,
  TillEventAnswerSchema,
  TillEventSchema,
  type Question,
  type TillEvent,
  type TillEventKind,
  type TillEventPayload,
  type TillEventRequest,
  type Waiting,
} from "@/lib/closing/events";
import { CashResultSchema, type CashResult } from "@/lib/closing/types";
import type { ShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import { clockChangeOfCopy, copyOf, copyOutdated, forgetCopies, keepsCopies, makeRoom } from "@/lib/offline-pages/copy";
import { deliveredAfter, keepDelivered } from "@/lib/offline-pages/delivered-kept";
import { getDeviceId, randomUuid } from "@/lib/pos/device";
import { isPublicDemo } from "@/lib/public-demo/config";
import { addDays } from "@/lib/time";
import { IdbOutboxStore, StoredEntrySchema, type OutboxStore, type StoreAnswer, type StoreChange, type StoredEntries, type StoredEntry } from "./outbox-store";
import { backoffDelay, getBrowserSaleQueue, waitIsOver, type FlushResult, type SaleQueueSnapshot } from "./sale-queue";
import type { QueuedSale } from "./sale-store";
import { noteClockMoved, onClockOfNow, sentAt, type ClockChange } from "./clock-moved";
import { getBrowserClock, type TillClock } from "./till-clock";
import { withRoom } from "./with-room";

/**
 * The tablet's outbox: waste, counts, scale totals, the drawer, prices put in the scales. submit() stores
 * an entry on the tablet and returns; this sends it to POST /api/pos/events when it can. The server keeps
 * one row per id, so sending again after a lost answer never counts twice.
 *
 * An entry leaves the tablet only when the server has said that it has it, or when a person takes it back.
 * Until then it is held (10 seconds of "Deshacer"), pending, a question or refused, and always in entries().
 *
 * Sales go first and know nothing of this file. One run at a time: one promise in the tab, a Web Lock
 * across tabs.
 */

export const EVENTS_ENDPOINT = "/api/pos/events";
export const CASH_PREVIEW_ENDPOINT = "/api/pos/cash-preview";
/** Nobody waits longer than this for a result: then the tablet says that it has none. */
const PREVIEW_TIMEOUT_MS = 4_000;
export const OUTBOX_LOCK = "huerta-outbox";
const CHANNEL = "huerta-outbox";
const REQUEST_TIMEOUT_MS = 15_000;
/** How long "Deshacer" is there. */
export const HOLD_MS = 10_000;

export interface Entry {
  /** event.event_id */
  id: string;
  /** The order on this tablet. */
  seq: number;
  /** delivered: the server has it, and the poll that shows it has not come yet. */
  state: StoredEntry["state"] | "delivered";
  /** What is sent, less sent_at and unsent_sales. */
  event: TillEvent;
  /** "Merma", "Tomate Daniela, 0,350 kg": written when it is made, so a list needs no catalogue. */
  label: { title: string; detail: string };
  attempts: number;
  hold_until?: number;
  question?: Question;
  refusal?: { status: number; code: string; message: string };
  /** delivered only: TillEventAnswer.result */
  result?: unknown;
}

/** What submit() takes, of whatever kind. Write a form's entry as NewEntry<"waste">: that one checks the payload. */
export interface AnyEntry {
  kind: TillEventKind;
  payload: TillEvent["payload"];
  label: Entry["label"];
  /** The business day it is about; today if left out. */
  day?: string;
  /** When it was done, by the tablet's own clock; now if left out. */
  at?: Date;
  /** Made when the form opens: a double tap then stores one entry. */
  id?: string;
  /** 10 seconds in which undo() takes it back, never sent. */
  hold?: true;
}

export interface NewEntry<K extends TillEventKind> extends AnyEntry {
  kind: K;
  payload: TillEventPayload<K>;
}

export interface OutboxStatus {
  /** A request is on its way. */
  sending: boolean;
  /** The last try got no answer. */
  offline: boolean;
  /** 401: nothing is sent until the PIN is entered. */
  authError: boolean;
  nextRetryAt: number | null;
  /** Written by another version of the app; sent once that version is back. */
  unreadable: number;
  /** The tablet does not store anything now: submit() will reject. */
  storageFailed: boolean;
}

/** What a page opened from its copy lacks: src/lib/offline-pages/delivered-kept.ts. */
export interface DeliveredKept {
  /** What was delivered after the copy this page was opened from. */
  since(): readonly { entry: StoredEntry; result: unknown }[];
  /** Before the entry leaves the tablet. */
  keep(entry: StoredEntry, result: unknown): void;
}

/** The outbox as one shop's till sees it. */
export interface Outbox {
  /** Resolves once it is on the tablet, never waits for the network. Rejects with an OutboxError: keep the form. */
  submit(entry: AnyEntry): Promise<Entry>;
  /** Only while it is held; false = too late. */
  undo(id: string): Promise<boolean>;
  /** A question or a refusal goes again, with the same id. Rejects like submit(). */
  revise(id: string, payload: TillEvent["payload"], label: Entry["label"]): Promise<void>;
  /** A refusal goes again as it was (after a 403). */
  retry(id: string): Promise<void>;
  /** A question or a refusal goes away, together with the entry that cancels it. */
  remove(id: string): Promise<void>;
  /** This shop's, in every state, oldest first. */
  entries(kind?: TillEventKind, day?: string): readonly Entry[];
  /** Every shop's: a tablet that has changed shops still shows what it kept. */
  all(): readonly Entry[];
  /** What the server makes of a count before it is saved, or why it would refuse it; null = it could not be asked. Send what waits first. */
  previewCount(day: string, payload: TillEventPayload<"cash_count">): Promise<CountPreview | null>;
  /** Sales and entries that are not on the server yet, of any shop. */
  readonly unsent: number;
  readonly status: OutboxStatus;
}

const ERRORS = {
  STORAGE: "No se pudo guardar en la tablet. Apúntalo en papel.",
  INVALID: "Este apunte no es válido. Revísalo.",
  GONE: "Este apunte ya se ha enviado o se ha quitado.",
} as const;

/** `code` and `message` as <ErrorNotice> takes them. */
export class OutboxError extends Error {
  constructor(
    readonly code: keyof typeof ERRORS,
    cause?: unknown,
  ) {
    super(ERRORS[code], { cause });
    this.name = "OutboxError";
  }
}

export type CountPreview = { result: CashResult; refused?: undefined } | { result?: undefined; refused: string };

/** What the outbox needs of the sale queue. */
export interface SalesQueue {
  flush(opts?: { force?: boolean }): Promise<FlushResult>;
  refresh(): Promise<void>;
  getSnapshot(): SaleQueueSnapshot;
  subscribe(listener: () => void): () => void;
  unsentSales(): readonly QueuedSale[];
  /** Somebody has moved the clock while the page is open. */
  clockMoved?(change: ClockChange): void;
}

interface ChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

export interface OutboxOptions {
  store: OutboxStore;
  sales: SalesQueue;
  fetchImpl: FetchLike;
  clock: TillClock;
  /** navigator.locks; null = no other tab, or an old browser. The server alone then keeps an entry from counting twice. */
  locks: Pick<LockManager, "request"> | null;
  channel: ChannelLike | null;
  now?: () => number;
  deviceId?: () => string | undefined;
  /** Called when an entry finds no room on the device: true once there is some more. */
  makeRoom?: () => Promise<boolean>;
  kept?: DeliveredKept;
  /** How the clock was moved before this page was opened, with entries waiting on the tablet. */
  clockChanged?: ClockChange | null;
  /** Says with a count, and with every poll, what this tablet has not sent. Not in the public demo: nobody has a second tablet there. */
  tellsWaiting?: boolean;
}

export interface OutboxSnapshot extends OutboxStatus {
  /** Every shop's, in every state, oldest first. */
  entries: readonly Entry[];
  /** Entries the server does not have yet, the unreadable ones too. */
  waiting: number;
}

export const EMPTY_OUTBOX: OutboxSnapshot = Object.freeze({
  entries: [],
  waiting: 0,
  sending: false,
  offline: false,
  authError: false,
  nextRetryAt: null,
  unreadable: 0,
  storageFailed: false,
});

/**
 * Why a run may start: `force` always (the PIN, "online", a key); `due` when the timer has measured the wait;
 * `new` for an entry that has just come, unless the last try got no answer; `tick` when the wait is over.
 */
type Reason = "force" | "due" | "new" | "tick";
type Stop = "offline" | "auth" | "server" | null;
type Outcome =
  | { kind: "done"; result: unknown }
  | { kind: "question"; question: Question }
  | { kind: "refused"; refusal: NonNullable<Entry["refusal"]> }
  | { kind: "server" }
  | { kind: "offline" }
  | { kind: "auth" };

export interface OutboxListener {
  /** The server has just taken it, whichever tab sent it. */
  delivered?(entry: Entry): void;
  /** Something was delivered: a poll that starts now shows it. */
  pollWanted?(): void;
}

/** What the drawer of a day rests on, besides the sales. */
const MONEY: ReadonlySet<TillEventKind> = new Set(["cash_movement", "cash_count", "scale_sales"]);

function daysOf(event: TillEvent): string[] {
  const days = [event.day];
  if (event.kind === "scale_sales") for (let d = event.payload.day_from; d < event.day && days.length < 8; d = addDays(d, 1)) days.push(d);
  return days;
}

const isHeld = (e: StoredEntry) => e.state === "held";
const released = (e: StoredEntry): StoredEntry => ({ ...withoutHold(e), state: "pending" });

function withoutHold(entry: StoredEntry): StoredEntry {
  const next = { ...entry };
  delete next.hold_until;
  return next;
}

/** Back to pending as if it had never been tried. */
function asNew(entry: StoredEntry, change: Partial<Pick<StoredEntry, "event" | "label">> = {}): StoredEntry {
  const next: StoredEntry = { ...entry, ...change, state: "pending", attempts: 0 };
  delete next.question;
  delete next.refusal;
  return next;
}

export class EntryOutbox {
  readonly clock: TillClock;
  private readonly store: OutboxStore;
  private readonly sales: SalesQueue;
  private readonly fetchImpl: FetchLike;
  private readonly locks: Pick<LockManager, "request"> | null;
  private readonly channel: ChannelLike | null;
  private readonly now: () => number;
  private readonly deviceId: () => string | undefined;
  private readonly tellsWaiting: boolean;
  private readonly makeRoom: OutboxOptions["makeRoom"];
  private readonly kept: DeliveredKept | undefined;
  private clockChanged: ClockChange | null;

  private snapshot: OutboxSnapshot = EMPTY_OUTBOX;
  private readonly subscribers = new Set<() => void>();
  private readonly listeners = new Set<OutboxListener>();
  private readonly offSales: () => void;

  /** As last read or written. */
  private stored: StoredEntries = { entries: [], unreadable: [] };
  /** The browser cleared its storage under us: these are put back. */
  private lost: readonly StoredEntry[] = [];
  private puttingBack = false;
  /** Taken back in this tab: a second tap on "Deshacer" must not hear that it was too late. */
  private readonly undone = new Set<string>();
  /** On the server, not yet in a poll. `no` counts the deliveries this tab has heard of. */
  private readonly delivered = new Map<string, { entry: Entry; no: number }>();
  private deliveries = 0;
  /** Storage answers in the order asked; an older one never replaces a newer one. */
  private asked = 0;
  private answered = 0;
  private lastSeq = 0;

  private running: Promise<void> | null = null;
  private again = false;
  private forced = false;
  private readonly tried = new Set<string>();
  /** This run met something that a later one may find mended. */
  private trouble = false;
  private failures = 0;
  private salesKnown = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: OutboxOptions) {
    this.store = options.store;
    this.sales = options.sales;
    this.fetchImpl = options.fetchImpl;
    this.clock = options.clock;
    this.locks = options.locks;
    this.channel = options.channel;
    this.now = options.now ?? Date.now;
    this.deviceId = options.deviceId ?? (() => undefined);
    this.tellsWaiting = options.tellsWaiting ?? true;
    this.makeRoom = options.makeRoom;
    this.kept = options.kept;
    this.clockChanged = options.clockChanged ?? null;
    this.clock.onMoved = (change) => {
      this.sales.clockMoved?.(change);
      this.clockMoved(change);
    };
    // As if they had just been delivered: they are part of the day until a poll that starts now has them.
    for (const { entry, result } of this.kept?.since() ?? []) this.delivered.set(entry.id, { entry: { ...entry, state: "delivered", result }, no: ++this.deliveries });
    this.lastSeq = Math.max(0, ...[...this.delivered.values()].map((d) => d.entry.seq));
    if (this.delivered.size > 0) this.publish();
    if (this.channel) this.channel.onmessage = (event) => this.onMessage(event.data);
    let salesOffline = this.sales.getSnapshot().offline;
    this.offSales = this.sales.subscribe(() => {
      const { offline } = this.sales.getSnapshot();
      // A sale got through: what waited for the network can go too.
      if (salesOffline && !offline && this.somethingPending()) void this.run("due");
      salesOffline = offline;
    });
  }

  // -- external store -------------------------------------------------------

  readonly subscribe = (listener: () => void): (() => void) => {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  };

  readonly getSnapshot = (): OutboxSnapshot => this.snapshot;

  listen(listener: OutboxListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Everything here was timed by the clock as it was. Told in the middle of drawing a screen, so the screens hear of it after. */
  private clockMoved(change: ClockChange): void {
    noteClockMoved("entries", change, [...this.stored.entries, ...this.lost, ...[...this.delivered.values()].map((d) => d.entry)].map((e) => e.id));
    queueMicrotask(() => this.publish());
  }

  private publish(patch: Partial<OutboxStatus> = {}): void {
    const here = this.here();
    const entries: Entry[] = [...here, ...[...this.delivered.values()].map((d) => d.entry)];
    for (const [i, entry] of entries.entries()) {
      const occurred_at = onClockOfNow(entry.id, entry.event.occurred_at);
      if (occurred_at !== entry.event.occurred_at) entries[i] = { ...entry, event: { ...entry.event, occurred_at } };
    }
    entries.sort((a, b) => a.seq - b.seq);
    const unreadable = this.stored.unreadable.length;
    this.snapshot = { ...this.snapshot, ...patch, entries, unreadable, waiting: here.length + unreadable };
    for (const subscriber of this.subscribers) subscriber();
  }

  /** What this tablet has and the server, as far as we know, has not. */
  private here(): readonly StoredEntry[] {
    const lost = this.lost.filter((e) => !this.stored.entries.some((s) => s.id === e.id));
    return [...this.stored.entries, ...lost].filter((e) => !this.delivered.has(e.id));
  }

  // -- storage --------------------------------------------------------------

  private async ask<T>(question: () => Promise<StoreAnswer<T>>): Promise<T> {
    const turn = ++this.asked;
    let answer: StoreAnswer<T>;
    try {
      answer = await question();
    } catch (err) {
      if (!this.snapshot.storageFailed) this.publish({ storageFailed: true });
      throw err;
    }
    if (answer.fresh) {
      const there = new Set(answer.after.entries.map((e) => e.id));
      this.lost = [...this.lost, ...this.stored.entries.filter((e) => !there.has(e.id) && !this.lost.some((l) => l.id === e.id))];
      if (this.lost.length > 0) log.warn("pos.outbox.storage_cleared", { entries: this.lost.length });
    }
    if (turn > this.answered) {
      this.answered = turn;
      this.stored = answer.after;
      const change = this.clockChanged;
      this.clockChanged = null;
      if (change) this.clockMoved(change);
      this.lastSeq = Math.max(this.lastSeq, ...answer.after.entries.map((e) => e.seq), ...answer.after.unreadable.map((e) => e.seq));
    }
    this.publish({ storageFailed: false });
    this.planHold();
    if (this.lost.length > 0) void this.putBack();
    return answer.result;
  }

  private change<T>(decide: (now: StoredEntries) => StoreChange<T>): Promise<T> {
    return this.ask(() => this.store.change(decide));
  }

  /** Another tab may have changed something. */
  async refresh(): Promise<void> {
    await this.readSales();
    await this.ask(() => this.store.read());
  }

  /** Once: from then on the queue itself keeps its list. */
  private async readSales(): Promise<void> {
    if (this.salesKnown) return;
    await this.sales.refresh();
    this.salesKnown = true;
  }

  private async putBack(): Promise<void> {
    if (this.puttingBack) return;
    this.puttingBack = true;
    const back = this.lost;
    try {
      await this.change(({ entries }) => ({ put: back.filter((e) => !this.delivered.has(e.id) && !entries.some((s) => s.id === e.id)), result: null }));
      this.lost = this.lost.filter((e) => !back.includes(e));
      this.publish();
    } catch (err) {
      log.warn("pos.outbox.not_put_back", {}, err);
    } finally {
      this.puttingBack = false;
    }
  }

  /** Changes one entry if it is still in one of these states; null = it is not. */
  private amend(id: string, states: readonly StoredEntry["state"][], to: (entry: StoredEntry) => StoredEntry): Promise<StoredEntry | null> {
    return this.change(({ entries }) => {
      const entry = entries.find((e) => e.id === id);
      if (entry === undefined || !states.includes(entry.state)) return { result: null };
      const next = to(entry);
      return { put: [next], result: next };
    });
  }

  private tell(message: unknown): void {
    try {
      this.channel?.postMessage(message);
    } catch {
      // A closed channel while the page goes away: the other tabs read again on their next tick.
    }
  }

  private onMessage(message: unknown): void {
    const { delivered, result } = (message ?? {}) as { delivered?: unknown; result?: unknown };
    const entry = StoredEntrySchema.safeParse(delivered);
    if (entry.success) this.markDelivered(entry.data, result);
    this.refresh().then(
      () => {
        if (entry.success) this.wantPoll();
      },
      (err: unknown) => log.warn("pos.outbox.refresh_failed", {}, err),
    );
  }

  // -- what a person does ---------------------------------------------------

  forShop(shopId: ShopId): Outbox {
    const all = () => this.snapshot.entries;
    const unsent = () => this.unsent();
    const status = () => this.snapshot;
    return {
      submit: (entry) => this.submit(shopId, entry),
      undo: (id) => this.undo(id),
      revise: (id, payload, label) => this.revise(id, payload, label),
      retry: (id) => this.retry(id),
      remove: (id) => this.remove(id),
      entries: (kind, day) => all().filter(({ event }) => event.shop_id === shopId && (kind === undefined || event.kind === kind) && (day === undefined || event.day === day)),
      all,
      previewCount: (day, payload) => this.previewCount(shopId, day, payload),
      get unsent() {
        return unsent();
      },
      get status() {
        return status();
      },
    };
  }

  unsent(): number {
    return this.snapshot.waiting + this.sales.unsentSales().length;
  }

  /** The evening a sale of this tablet belongs to: the drawer's day ends at 06:00. */
  private eveningOf(soldAt: string): string {
    return closingDayAt(new Date(Date.parse(soldAt) + this.clock.wrongBy()));
  }

  /**
   * The days of which this tablet still has money the server lacks: sales, refused ones too, and entries in any state.
   * `but`: the count that is just being sent, and with it any other one of the same evening, which it takes the place of.
   */
  waiting(shopId: ShopId, but?: TillEvent): Waiting {
    const as_of = this.clock.asOf();
    const days = new Set(this.sales.unsentSales().filter((s) => s.request.shop_id === shopId).map((s) => this.eveningOf(s.request.sold_at)));
    for (const { event } of this.here()) {
      if (event.shop_id !== shopId || !MONEY.has(event.kind) || (but && (event.event_id === but.event_id || (event.kind === but.kind && event.day === but.day)))) continue;
      for (const day of daysOf(event)) days.add(day);
    }
    // Nobody can tell here what they are about.
    if (this.stored.unreadable.length > 0) days.add(closingDayAt(this.clock.now()));
    return { as_of, days: [...days].sort().slice(-60) };
  }

  /** What a poll adds to its address; "" = nothing to say. */
  pollWords(shopId: ShopId): string {
    const device = this.deviceId();
    // Before the storage has been read once nobody knows what is in it.
    if (!this.tellsWaiting || device === undefined || !this.salesKnown || this.answered === 0 || this.snapshot.storageFailed) return "";
    const { as_of, days } = this.waiting(shopId);
    return `&device=${encodeURIComponent(device)}&as_of=${encodeURIComponent(as_of)}&waiting=${days.join(",")}`;
  }

  /** What only this moment knows of an entry. */
  private attempt(event: TillEvent): Omit<TillEventRequest, keyof TillEvent> {
    this.clock.look();
    return {
      sent_at: sentAt(event.event_id, this.now()),
      unsent_sales: this.sales.unsentSales().filter(({ request }) => request.shop_id === event.shop_id && this.eveningOf(request.sold_at) === event.day).length,
      ...(event.kind === "cash_count" && this.tellsWaiting ? { waiting: this.waiting(event.shop_id, event) } : {}),
    };
  }

  private async previewCount(shopId: ShopId, day: string, payload: TillEventPayload<"cash_count">): Promise<CountPreview | null> {
    const device_id = this.deviceId();
    const event = TillEventSchema.safeParse({ event_id: randomUuid(), shop_id: shopId, day, occurred_at: new Date(this.now()).toISOString(), ...(device_id === undefined ? {} : { device_id }), kind: "cash_count", payload });
    if (!event.success) return null;
    const answer = await requestJson(CASH_PREVIEW_ENDPOINT, { method: "POST", json: { ...event.data, ...this.attempt(event.data) }, schema: CashResultSchema, timeoutMs: PREVIEW_TIMEOUT_MS, fetchImpl: this.fetchImpl });
    if (answer.ok) return { result: answer.data };
    if (answer.status === null || answer.code === "INVALID_RESPONSE" || answer.code.startsWith("HTTP_")) return null;
    return classifyEventAnswer(answer.status, answer.code) === "refused" ? { refused: answer.message } : null;
  }

  private async submit(shopId: ShopId, entry: AnyEntry): Promise<Entry> {
    if (this.clockChanged) await this.refresh();
    this.clock.look();
    const at = entry.at ?? new Date(this.now());
    const id = entry.id ?? randomUuid();
    const already = this.delivered.get(id);
    if (already) return already.entry;
    const device_id = this.deviceId();
    const event = TillEventSchema.safeParse({
      event_id: id,
      shop_id: shopId,
      day: entry.day ?? this.clock.day(at),
      occurred_at: at.toISOString(),
      ...(device_id === undefined ? {} : { device_id }),
      kind: entry.kind,
      payload: entry.payload,
    });
    if (!event.success) throw new OutboxError("INVALID", event.error);
    const holds = entry.hold === true ? { hold_until: this.now() + HOLD_MS } : {};
    const made: StoredEntry = { id, seq: 0, state: entry.hold === true ? "held" : "pending", event: event.data, label: { title: entry.label.title, detail: entry.label.detail }, attempts: 0, ...holds };
    let stored: StoredEntry;
    try {
      const store = () =>
        this.change(({ entries, unreadable }) => {
          const before = entries.find((e) => e.id === id);
          if (before) return { result: before };
          const seq = Math.max(this.lastSeq, ...entries.map((e) => e.seq), ...unreadable.map((e) => e.seq)) + 1;
          const next = { ...made, seq };
          // What was held before goes before: "Terminar" is always the last.
          return { put: [...entries.filter(isHeld).map(released), next], result: next };
        });
      stored = await withRoom(store, this.makeRoom);
    } catch (err) {
      log.warn("pos.outbox.store_failed", { kind: entry.kind }, err);
      throw new OutboxError("STORAGE", err);
    }
    this.changed();
    return stored;
  }

  private async undo(id: string): Promise<boolean> {
    try {
      const undone = await this.change(({ entries }) => {
        const held = entries.some((e) => e.id === id && isHeld(e));
        return { remove: held ? [id] : [], result: held };
      });
      if (undone) {
        this.undone.add(id);
        this.tell("changed");
      }
      return this.undone.has(id);
    } catch (err) {
      // Still there, so it will be sent: too late is the truth.
      log.warn("pos.outbox.undo_failed", {}, err);
      return false;
    }
  }

  private async revise(id: string, payload: TillEvent["payload"], label: Entry["label"]): Promise<void> {
    let invalid: unknown = null;
    await this.sendAgain(id, ["question", "refused"], (entry) => {
      const event = TillEventSchema.safeParse({ ...entry.event, payload });
      if (event.success) return asNew(entry, { event: event.data, label: { title: label.title, detail: label.detail } });
      invalid = event.error;
      return entry;
    });
    if (invalid !== null) throw new OutboxError("INVALID", invalid);
  }

  private async retry(id: string): Promise<void> {
    await this.sendAgain(id, ["refused"], (entry) => asNew(entry));
  }

  private async sendAgain(id: string, states: readonly StoredEntry["state"][], to: (entry: StoredEntry) => StoredEntry): Promise<void> {
    let next: StoredEntry | null;
    try {
      next = await this.amend(id, states, to);
    } catch (err) {
      throw new OutboxError("STORAGE", err);
    }
    if (next === null) throw new OutboxError("GONE");
    this.tried.delete(id);
    this.changed();
  }

  private async remove(id: string): Promise<void> {
    let left: boolean;
    try {
      left = await this.change(({ entries }) => {
        const entry = entries.find((e) => e.id === id);
        if (entry === undefined) return { result: false };
        if (entry.state !== "question" && entry.state !== "refused") return { result: true };
        const gone = new Set([id]);
        // In order: an entry that cancels comes after the one it cancels.
        for (const e of entries) {
          const target = e.event.kind === "cash_movement" ? dependsOn(e.event) : null;
          if (target !== null && gone.has(target)) gone.add(e.id);
        }
        return { remove: [...gone], result: false };
      });
    } catch (err) {
      throw new OutboxError("STORAGE", err);
    }
    if (left) throw new OutboxError("GONE");
    this.changed();
  }

  /** After a change by a person: the other tabs hear of it, and what can go goes. */
  private changed(): void {
    this.tell("changed");
    if (this.somethingPending()) void this.run("new");
  }

  private somethingPending(): boolean {
    return this.stored.entries.some((e) => e.state === "pending");
  }

  // -- the ten seconds ------------------------------------------------------

  /** Over at its time, and also when the clock has been set back so that more than ten seconds are left. */
  private holdIsOver(entry: StoredEntry): boolean {
    const left = (entry.hold_until ?? 0) - this.now();
    return left <= 0 || left > HOLD_MS;
  }

  private planHold(): void {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    const held = this.stored.entries.filter(isHeld);
    if (held.length === 0) return;
    const wait = Math.min(...held.map((e) => (this.holdIsOver(e) ? 0 : (e.hold_until ?? 0) - this.now())));
    this.holdTimer = setTimeout(() => void this.release((e) => this.holdIsOver(e)), wait);
  }

  /** The screen goes dark, or somebody leaves the till: what is held goes now. */
  releaseHeld(): Promise<void> {
    return this.release(() => true);
  }

  private async release(which: (entry: StoredEntry) => boolean): Promise<void> {
    if (!this.stored.entries.some(isHeld)) return;
    try {
      await this.change(({ entries }) => ({ put: entries.filter((e) => isHeld(e) && which(e)).map(released), result: null }));
      this.changed();
    } catch (err) {
      // Still held: the next tick, or the next start of the page, releases it.
      log.warn("pos.outbox.release_failed", {}, err);
    }
  }

  // -- polls ----------------------------------------------------------------

  /** Call when a poll starts, and give what it returns to pollArrived(). */
  pollStarted(): number {
    return this.deliveries;
  }

  /** `withClosing`: it brought the shop's day, so what was delivered before it started is in there. */
  pollArrived(started: number, withClosing: boolean): void {
    if (withClosing) {
      let dropped = false;
      for (const [id, { no }] of this.delivered) {
        // Not yet deleted here: it would come back as waiting.
        if (no > started || this.stored.entries.some((e) => e.id === id)) continue;
        this.delivered.delete(id);
        dropped = true;
      }
      if (dropped) this.publish();
    }
    // The server knows this tablet again: the PIN was entered, here or in another tab.
    if (this.snapshot.authError) void this.run("force");
  }

  // -- sending --------------------------------------------------------------

  /** The till is on screen (again): read what is there and try at once, also after a 401. */
  async resume(): Promise<void> {
    await this.refresh().catch((err: unknown) => log.warn("pos.outbox.refresh_failed", {}, err));
    await this.run("force");
  }

  /** Every 15 seconds, and when the screen lights up. */
  tick(): void {
    if (this.snapshot.storageFailed) {
      this.refresh().then(() => this.run("tick"), () => undefined);
      return;
    }
    if (this.lost.length > 0) void this.putBack();
    if (this.stored.entries.some((e) => isHeld(e) && this.holdIsOver(e))) void this.release((e) => this.holdIsOver(e));
    if (this.somethingPending()) void this.run("tick");
  }

  run(reason: Reason): Promise<void> {
    if (reason === "force") this.forced = true;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    if (!this.mayRun(reason)) return Promise.resolve();
    this.running = this.work();
    return this.running;
  }

  private mayRun(reason: Reason): boolean {
    if (reason === "force") return true;
    if (this.snapshot.authError) return false;
    if (reason === "due" || (reason === "new" && !this.snapshot.offline)) return true;
    return waitIsOver(this.snapshot.nextRetryAt, this.now());
  }

  private async work(): Promise<void> {
    this.tried.clear();
    this.trouble = false;
    let stop: Stop = null;
    try {
      for (;;) {
        const force = this.forced;
        [this.forced, this.again] = [false, false];
        const drain = () => this.drain(force);
        stop = this.locks ? await this.locks.request(OUTBOX_LOCK, drain) : await drain();
        if (this.forced) this.tried.clear();
        else if (stop !== null || !this.again) break;
      }
    } catch (err) {
      // Storage: nothing was lost, everything is where it was.
      log.warn("pos.outbox.run_failed", {}, err);
      this.trouble = true;
    }
    this.running = null;
    this.forced = false;
    this.plan(stop);
  }

  private plan(stop: Stop): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (stop === "auth") {
      this.publish({ sending: false, authError: true, offline: false, nextRetryAt: null });
      return;
    }
    if (!this.trouble) {
      this.failures = 0;
      this.publish({ sending: false, nextRetryAt: null });
      return;
    }
    this.failures += 1;
    const delay = backoffDelay(this.failures);
    this.retryTimer = setTimeout(() => void this.run("due"), delay);
    this.publish({ sending: false, nextRetryAt: this.now() + delay });
  }

  /** What can go now, oldest first: an entry that refers to one still on the tablet waits for it. */
  private ready(): StoredEntry[] {
    const here = this.here();
    const ids = new Set([...here, ...this.stored.unreadable].map((e) => e.id));
    return here.filter((e) => {
      if (e.state !== "pending" || this.tried.has(e.id)) return false;
      const target = dependsOn(e.event);
      return target === null || !ids.has(target);
    });
  }

  private async drain(force: boolean): Promise<Stop> {
    await this.refresh();
    await this.clearDelivered();
    /** Server faults in a row. */
    let row: StoredEntry[] = [];
    let probing = false;
    for (;;) {
      const ready = this.ready();
      let next = ready.at(0);
      if (row.length >= 2) {
        // Two in a row: the server is not well. But if both have always failed, it may be only those two,
        // and everything behind them would wait for ever: the least tried one decides.
        if (probing || row.some((e) => e.attempts === 0)) return "server";
        next = ready.reduce<StoredEntry | undefined>((least, e) => (least === undefined || e.attempts < least.attempts ? e : least), undefined);
        probing = true;
      }
      if (next === undefined) return null;
      const sales = await this.salesFirst(force);
      force = false;
      if (sales !== null) return sales;

      this.tried.add(next.id);
      this.publish({ sending: true });
      const outcome = await this.send(next);
      this.publish(outcome.kind === "offline" ? { offline: true } : { offline: false, ...(outcome.kind === "auth" ? {} : { authError: false }) });
      if (outcome.kind === "auth") return "auth";
      if (outcome.kind === "offline") {
        this.trouble = true;
        return "offline";
      }
      if (outcome.kind === "server") {
        this.trouble = true;
        row = [...row, next];
        await this.amend(next.id, ["pending"], (e) => ({ ...e, attempts: e.attempts + 1 }));
        continue;
      }
      [row, probing] = [[], false];
      if (outcome.kind === "done") await this.deliver(next, outcome.result);
      else if (outcome.kind === "question") await this.amend(next.id, ["pending"], (e) => ({ ...e, state: "question", question: outcome.question }));
      else await this.amend(next.id, ["pending"], (e) => ({ ...e, state: "refused", refusal: outcome.refusal }));
      if (outcome.kind !== "done") this.tell("changed");
    }
  }

  /**
   * Every sale goes before every entry. null = go on. A sale the server itself fails on holds nothing up;
   * no answer, or no PIN, stops the entries too. Only a forced run forces the sales: each failure doubles
   * their own wait, and sales never wait for entries.
   */
  private async salesFirst(force: boolean): Promise<Stop> {
    await this.readSales();
    for (let round = 0; round < 3 && this.sales.getSnapshot().pendingCount > 0; round++) {
      const result = await this.sales.flush({ force: force && round === 0 });
      const { authError, offline } = this.sales.getSnapshot();
      if (result.stoppedBy === "auth" || authError) return "auth";
      if (offline) {
        this.trouble = true;
        this.publish({ offline: true });
        return "offline";
      }
      // Nothing moved: what is left is a sale the server always fails on.
      if (result.skipped || result.stoppedBy !== null || result.sent + result.failed === 0) return null;
    }
    return null;
  }

  private async send(entry: StoredEntry): Promise<Outcome> {
    const { event } = entry;
    const answer = await requestJson(EVENTS_ENDPOINT, {
      method: "POST",
      json: { ...event, ...this.attempt(event) } as TillEventRequest,
      schema: TillEventAnswerSchema,
      timeoutMs: REQUEST_TIMEOUT_MS,
      fetchImpl: this.fetchImpl,
    });
    // A 2xx proves nothing without this entry's id (a login page, a proxy): sending again is safe.
    if (answer.ok) return answer.data.event_id === entry.id ? { kind: "done", result: answer.data.result } : { kind: "server" };
    if (answer.status === null) return { kind: "offline" };
    // Nor is an error without our envelope an answer to this entry: the platform, a proxy, or a version without this route.
    if (answer.code === "INVALID_RESPONSE" || answer.code.startsWith("HTTP_")) return { kind: "server" };
    const refusal = { status: answer.status, code: answer.code, message: answer.message };
    switch (classifyEventAnswer(answer.status, answer.code)) {
      case "auth":
        return { kind: "auth" };
      case "question": {
        const question = QuestionSchema.safeParse(answer.details);
        // A question this version does not know cannot be asked: it is shown with the server's words.
        return question.success ? { kind: "question", question: question.data } : { kind: "refused", refusal };
      }
      case "refused":
        return { kind: "refused", refusal };
      default:
        return { kind: "server" };
    }
  }

  private async deliver(entry: StoredEntry, result: unknown): Promise<void> {
    this.markDelivered(entry, result);
    this.kept?.keep(entry, result);
    // Before it is deleted: another tab that reads meanwhile must not find it nowhere.
    this.tell({ delivered: entry, result });
    try {
      await this.change(() => ({ remove: [entry.id], result: null }));
    } catch (err) {
      // The server has it. If the page restarts before it is deleted, it goes once more and is a duplicate there.
      log.warn("pos.outbox.not_deleted", {}, err);
    }
    this.tell("changed");
    this.wantPoll();
  }

  private markDelivered(stored: StoredEntry, result: unknown): void {
    if (this.delivered.has(stored.id)) return;
    const entry: Entry = { ...stored, state: "delivered", result };
    this.delivered.set(stored.id, { entry, no: ++this.deliveries });
    this.publish();
    for (const listener of this.listeners) listener.delivered?.(entry);
  }

  private wantPoll(): void {
    for (const listener of this.listeners) listener.pollWanted?.();
  }

  private async clearDelivered(): Promise<void> {
    const done = this.stored.entries.filter((e) => this.delivered.has(e.id)).map((e) => e.id);
    if (done.length > 0) await this.change(() => ({ remove: done, result: null }));
  }

  /** Timers, the channel and the sales' listener (tests). */
  dispose(): void {
    this.offSales();
    for (const timer of [this.retryTimer, this.holdTimer]) if (timer) clearTimeout(timer);
    if (this.channel) {
      this.channel.onmessage = null;
      this.channel.close();
    }
    this.subscribers.clear();
    this.listeners.clear();
  }
}

const KEPT: DeliveredKept = {
  since: () => {
    const copy = copyOf(undefined);
    return copy?.kind === "till" ? deliveredAfter(copy.delivered) : [];
  },
  keep: (entry, result) => {
    if (!keepsCopies()) return;
    // A copy that does not know of it would have it noted twice: better none.
    if (!keepDelivered(entry, result)) void forgetCopies();
    copyOutdated();
  },
};

let browserOutbox: EntryOutbox | null = null;

/** One per tab, made on first use, like getBrowserSaleQueue(). */
export function getBrowserOutbox(): EntryOutbox {
  if (typeof window === "undefined") throw new Error("getBrowserOutbox() is browser-only");
  if (!browserOutbox) {
    browserOutbox = new EntryOutbox({
      store: new IdbOutboxStore(),
      sales: getBrowserSaleQueue(),
      fetchImpl: (input, init) => fetch(input, init),
      clock: getBrowserClock(),
      clockChanged: clockChangeOfCopy(),
      locks: "locks" in navigator ? navigator.locks : null,
      channel: typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL),
      deviceId: getDeviceId,
      tellsWaiting: !isPublicDemo(),
      makeRoom,
      kept: KEPT,
    });
  }
  return browserOutbox;
}
