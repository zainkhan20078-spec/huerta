"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { PurchaseOrder } from "@/lib/buying";
import { requestJson } from "@/lib/client/request";
import { log } from "@/lib/log";
import { copyOf, copyOutdated, keepsCopies } from "@/lib/offline-pages/copy";
import { keepOrder, keptOrder } from "@/lib/offline-pages/order-kept";
import { applyOrder, keepLines, removeLines, type OrderData, type OrderLine, type Switches } from "@/lib/purchase/order";
import { ORDER_URL, OrderClockSchema, OrderResponseSchema, serverOffset, type DroppedPart } from "@/lib/purchase/order-api";
import { addBudget, addLines, EMPTY, QUEUE_PREFIX, overlay, pendingCount, queuedDays, readQueue, requestOf, settled, writeQueue, type Queue } from "@/lib/purchase/save-queue";
import type { PurchaseView } from "@/lib/purchase/types";

/**
 * His order on the screen: a change shows at once, is kept on the device and is sent until it
 * arrives. One request at a time; only absolute figures, so sending one twice changes nothing.
 */

/** After the last tap; he may still be at the + key. */
const DEBOUNCE_MS = 1_000;
const RETRY_MS = 15_000;
const TIMEOUT_MS = 15_000;
/** Older than this when the screen opens: it was waiting from another time, and is said once it has left. */
const LATE_MS = 10 * 60_000;

// ---------------------------------------------------------------------------
// The queue of each day: in memory, and on the device when it has room
// ---------------------------------------------------------------------------

const queues = new Map<string, Queue>();
const listeners = new Set<() => void>();

function get(day: string): Queue {
  let queue = queues.get(day);
  if (!queue) queues.set(day, (queue = readQueue(window.localStorage, day)));
  return queue;
}

function put(day: string, queue: Queue): void {
  queues.set(day, queue);
  writeQueue(window.localStorage, day, queue);
  for (const listener of listeners) listener();
}

/** Another tab of this device wrote. */
function forget(event: StorageEvent): void {
  if (event.key !== null && !event.key.startsWith(QUEUE_PREFIX)) return;
  queues.clear();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", forget);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", forget);
  };
}

// ---------------------------------------------------------------------------
// Our clock, as this device knows it
// ---------------------------------------------------------------------------

/** What to add to the device's clock. Read from the server when there is signal; until then, from when the page was made. */
let offset: number | null = null;
const now = () => new Date(Date.now() + (offset ?? 0)).toISOString();

async function readClock(): Promise<void> {
  const sent = Date.now();
  const result = await requestJson(ORDER_URL, { method: "GET", schema: OrderClockSchema, timeoutMs: TIMEOUT_MS });
  if (result.ok) offset = serverOffset(result.data.now, sent, Date.now());
}

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  /** No answer came: it waits and leaves by itself. */
  | { kind: "offline" }
  | { kind: "session" }
  | { kind: "refused"; message: string };

export interface Ordered {
  view: PurchaseView;
  save: SaveState;
  pending: number;
  /** The products waiting, by name, for the line that says one could not be saved. */
  waiting: readonly string[];
  /** Changes that had been waiting since another time and have now arrived. */
  arrived: { sent: number; beaten: number } | null;
  /** What the server did not keep because its switch is off. */
  dropped: readonly DroppedPart[];
  write: (productId: string, crates: number | null) => void;
  setBudget: (value: number | null) => void;
  keep: () => void;
  removeMine: () => void;
  /** Sends now: a sheet was closed, or "Reintentar". */
  send: () => void;
}

/** `base`: the calculation; `data`: null while both switches are off, and then nothing is added, kept or sent. */
export function useOrder(base: PurchaseView, data: OrderData | null, switches: Switches): Ordered {
  const day = base.day;
  const on = data !== null;
  const queue = useSyncExternalStore(subscribe, () => (on ? get(day) : EMPTY), () => EMPTY);
  const [answered, setAnswered] = useState<PurchaseOrder | null>(null);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [arrived, setArrived] = useState<Ordered["arrived"]>(null);
  const [dropped, setDropped] = useState<readonly DroppedPart[]>([]);
  const inFlight = useRef(false);
  /** When the order on the screen was read, by our clock, and what was written here since, by product. */
  const readAt = useRef(Date.parse(base.asOf));
  const wrote = useRef(new Map<string, number>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Figures that waited from before the screen was opened: day, product -> crates. */
  const late = useRef<Map<string, number | null> | null>(null);

  // On a page opened without a network: what the server answered after that copy was made.
  const kept = useSyncExternalStore(subscribe, () => (on && copyOf(base.asOf) !== null ? keptOrder(day) : null), () => null);
  const last = answered ?? kept;
  // The newer of the two: the page's (also after "Actualizar") and the last answer.
  const stored = data && (last && (last.updated_at ?? "") >= (data.order.updated_at ?? "") ? last : data.order);
  const view = useMemo(
    () => (data && stored ? applyOrder(base, { ...data, order: overlay(stored, queue) }, switches, touched) : base),
    [base, data, stored, queue, switches, touched],
  );

  useEffect(() => {
    readAt.current = Date.parse(base.asOf);
    offset ??= copyOf(base.asOf)?.skew ?? Date.parse(base.asOf) - Date.now();
  }, [base.asOf]);
  useEffect(() => {
    if (answered) readAt.current = Date.parse(now());
  }, [answered]);
  const seenAt = (productId: string) => new Date(Math.max(readAt.current, (wrote.current.get(productId) ?? -1) + 1)).toISOString();

  const send = useCallback(
    async (keepalive = false) => {
      if (!on || inFlight.current) return;
      if (timer.current) clearTimeout(timer.current);
      inFlight.current = true;
      try {
        // Also what waits for another day: tomorrow's order written last night leaves from today's screen.
        for (const queuedDay of queuedDays(window.localStorage).concat(pendingCount(get(day)) > 0 ? [day] : []).filter((d, i, all) => all.indexOf(d) === i)) {
          while (pendingCount(get(queuedDay)) > 0) {
            setSave({ kind: "saving" });
            const request = requestOf(get(queuedDay), queuedDay);
            const result = await requestJson(ORDER_URL, {
              method: "POST",
              json: request,
              schema: OrderResponseSchema,
              timeoutMs: TIMEOUT_MS,
              ...(keepalive && { fetchImpl: (url: string, init: RequestInit) => fetch(url, { ...init, keepalive: true }) }),
            });
            put(queuedDay, settled(get(queuedDay), request, result.ok));
            if (!result.ok) {
              if (result.code === "ENTRY_DAY_NOT_ALLOWED") {
                put(queuedDay, EMPTY);
                setSave({ kind: "refused", message: `Lo escrito para el ${queuedDay.slice(8)}/${queuedDay.slice(5, 7)} ya no se puede guardar.` });
                break;
              }
              if (result.status === 401 || result.code === "OWNER_ONLY" || result.code === "FORBIDDEN") setSave({ kind: "session" });
              else if (result.status === null) setSave({ kind: "offline" });
              else setSave({ kind: "refused", message: result.message });
              return;
            }
            if (result.data.dropped) setDropped(result.data.dropped);
            if (queuedDay === day) setAnswered(result.data);
            if (keepsCopies()) keepOrder(queuedDay, result.data);
            copyOutdated();
            if (late.current && queuedDay === day && request.lines) {
              const stands = new Map(result.data.lines.map((l) => [l.product_id, l.crates]));
              const old = request.lines.filter((l) => late.current!.has(l.product_id));
              const beaten = old.filter((l) => (stands.get(l.product_id) ?? null) !== l.crates).length;
              if (old.length > 0) setArrived({ sent: old.length - beaten, beaten });
              late.current = null;
            }
          }
        }
        setSave((now) => (now.kind === "refused" ? now : { kind: "idle" }));
      } catch (err) {
        log.error("purchase.order_send_failed", { day }, err);
        setSave({ kind: "offline" });
      } finally {
        inFlight.current = false;
      }
    },
    [day, on],
  );

  const change = useCallback(
    (next: Queue, ids: readonly string[]) => {
      put(day, next);
      if (ids.length > 0) setTouched((before) => new Set([...before, ...ids]));
      setSave((now) => (now.kind === "offline" || now.kind === "session" ? now : { kind: "saving" }));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void send(), DEBOUNCE_MS);
    },
    [day, send],
  );
  /** `touched`: a row he changed himself stays on the list; keeping the whole order puts none on it. */
  const writeLines = useCallback((lines: OrderLine[], touched = false) => change(addLines(get(day), lines), touched ? lines.map((l) => l.product_id) : []), [change, day]);
  const write = useCallback(
    (productId: string, crates: number | null) => {
      const calculated = view.rows.find((r) => r.id === productId)?.own?.calculated ?? null;
      const at = now();
      wrote.current.set(productId, Date.parse(at));
      writeLines([{ product_id: productId, crates, calculated, written_at: at }], true);
    },
    [view, writeLines],
  );

  useEffect(() => {
    if (!on) return;
    const waiting = get(day);
    const old = Object.entries(waiting.lines).filter(([, l]) => Date.parse(now()) - Date.parse(l.written_at) > LATE_MS);
    if (old.length > 0) late.current = new Map(old.map(([id, l]) => [id, l.crates]));
    const hidden = () => {
      if (document.visibilityState === "hidden") void send(true);
      else void send();
    };
    const online = () => void readClock().then(() => send());
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hidden);
    const retry = setInterval(() => void send(), RETRY_MS);
    const first = setTimeout(online, 0);
    return () => {
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hidden);
      clearInterval(retry);
      clearTimeout(first);
    };
  }, [day, on, send]);

  const names = new Map(view.rows.map((r) => [r.id, r.name]));
  return {
    view,
    save,
    pending: pendingCount(queue),
    waiting: Object.keys(queue.lines).flatMap((id) => names.get(id) ?? []),
    arrived,
    dropped,
    write,
    setBudget: (value) => change(addBudget(get(day), value, now()), []),
    keep: () => writeLines(keepLines(view.rows, seenAt)),
    removeMine: () => writeLines(removeLines(view.rows, seenAt)),
    send: () => void send(),
  };
}
