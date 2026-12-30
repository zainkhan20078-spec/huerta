"use client";

import { ArrowLeft, ShoppingCart } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Notice } from "@/components/ui/Notice";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useDraft } from "@/hooks/useDraft";
import { useDrafts } from "@/hooks/useDrafts";
import { useLeaveTill } from "@/hooks/useLeaveTill";
import { closingDayAt, shortDay } from "@/lib/closing/closing-day";
import { concerns, mergedDay } from "@/lib/closing/merge";
import { closesShop, eveningOf, type Evening } from "@/lib/closing/status";
import type { ClosingInfo, ClosingStepId } from "@/lib/closing/types";
import { wasteLines } from "@/lib/closing/waste";
import { closedAtText, longDay, missingHead, missingList, STEP_WORDS } from "@/lib/closing/words";
import { useFeatures } from "@/lib/features/client";
import { formatEur, formatInt } from "@/lib/money";
import { COUNTED_STEP, UnitCountDraftSchema } from "@/lib/closing/unit-count";
import { draftKey, getBrowserDrafts } from "@/lib/offline/drafts";
import { soldByUnit } from "@/lib/pos/unit-stock";
import { OutboxError, type Entry } from "@/lib/offline/outbox";
import { whenText } from "@/lib/pos/pending-words";
import { EntryQuestion } from "../pending/EntryQuestion";
import { EntryRefusal } from "../pending/EntryRefusal";
import { useTill } from "../till-context";
import { offlineNote, useTillStored } from "./offline-note";
import { AskPanel } from "./AskPanel";
import type { AnyClosingStep, ClosingPart, PartProps, StepContext, StepEntry } from "./closing-step";
import { ClosingList } from "./ClosingList";
import { ActColumn, AmountRow, RowGroup, StepFrame, FrameContext, type FrameAction, type FrameKey } from "./frame";
import { PACKAGED_ROW, STEP_FEATURES, STEPS, WASTE_ROW } from "./steps";
import { chargedToday, leftOver, useOnTablet } from "./UnfinishedLine";

/** Where the closing opens. */
export interface ClosingStart {
  day: string | null;
  part: ClosingPart | null;
  /** A refused or doubted entry, to put right in its own form. */
  entry?: Entry;
}

export interface ClosingShellProps {
  /** The row that leads to "Precios nuevos", where the shop keys its prices into a scale. */
  prices?: ReactNode;
  start: ClosingStart;
  actor: "staff" | "owner";
  tillOn: boolean;
  demo: boolean;
  /** The ticket not charged yet, in euros; 0 = none. */
  openTicket: number;
  /** The till's one status, <SyncStatus>. */
  status: ReactNode;
  /** The way back to the till; null where the tablet does nothing else. */
  onLeave: (() => void) | null;
  /** The owner came from Cierre and goes back there: this is no till for him. */
  backTo?: string;
  /** The till's own waste screen. */
  onWaste: (() => void) | null;
  onMoney: ((day: string) => void) | null;
  /** A short line at the foot of the screen: "Contados 8 productos." */
  say?: (line: string) => void;
  /** A way out was tapped without a network. */
  onStay: () => void;
  /** A step is open: switches changed meanwhile wait. */
  onBusy: (busy: boolean) => void;
}

/** What is open. `on`: the evening it was opened in. */
interface Place {
  on: string;
  day: string;
  part: ClosingPart | null;
  /** The step that opened this one. */
  from?: ClosingPart | null;
}
const PlaceSchema = z.object({ on: z.string(), day: z.string(), part: z.enum(["counts", "scale_sales", "cash_count", "waste", "packaged"]).nullable() });

/** Longest the owner waits for his entry to arrive before he sees Cierre again. */
const SETTLE_MS = 5_000;
const CLOCK_MS = 30_000;
/** Polls come every 8 to 30 s: an answer older than this is an old one. */
const FRESH_MS = 60_000;

/** The screen follows the clock also while no poll comes. */
function useClockTick(): void {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
}

const rowOf = (part: ClosingPart | null) => (part === "waste" ? WASTE_ROW : part === "packaged" ? PACKAGED_ROW : null);

/**
 * "Cerrar tienda": the list, one step at a time, and "Tienda cerrada". It is a view inside the till, which keeps its
 * ticket, its queue and its scale. Everything typed is on the tablet at every key, everything saved is on the
 * tablet before it is on the server, so all of it works without a network and is there again after a customer, a
 * reload, a restart and midnight.
 */
export function ClosingShell({ start, actor, tillOn, demo, openTicket, status, onLeave, backTo, onWaste, onMoney, say, onStay, onBusy, prices }: ClosingShellProps) {
  const { shop, clock, closing: info, polledAt, outbox, sales, settle, products, chargedSince } = useTill();
  const on = useFeatures();
  const leaveTo = useLeaveTill(onStay);
  useClockTick();
  const onTablet = useOnTablet();

  const today = closingDayAt(clock.now());
  const [remembered, remember] = useDraft(shop.id, null, "closing", PlaceSchema);
  const [moved, setMoved] = useState<Place | null>(start.day !== null || start.part !== null ? { on: today, day: start.day ?? today, part: start.part } : null);
  const [correcting, setCorrecting] = useState<Entry | null>(start.entry ?? null);
  const [lit, setLit] = useState<ClosingPart | null>(null);
  const [changing, setChanging] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ text: string; again?: () => void } | null>(null);
  const onItsWay = useRef(new Map<string, Promise<Entry>>());
  const [storing] = useState(() => () => onItsWay.current.size > 0);

  // Without a tap here it is where it was left, also after a restart.
  const left: Place | null = moved ?? (backTo === undefined && remembered?.on === today ? remembered : null);
  const open: Place = left ?? { on: today, day: today, part: null };
  // A list left open overnight goes on to the new day; an open step never changes its day.
  const place: Place = open.part === null && open.on !== today && backTo === undefined ? { on: today, day: today, part: null } : open;

  const [countedToday] = useDraft(shop.id, today, COUNTED_STEP, UnitCountDraftSchema);
  const unitGoods = products.filter(soldByUnit);

  const switchedOn = STEPS.map((s) => s.id).filter((id) => on(STEP_FEATURES[id]) || id === place.part);
  const step = STEPS.find((s) => s.id === place.part && switchedOn.includes(s.id)) ?? null;
  const row = rowOf(place.part);
  const part: ClosingPart | null = step?.id ?? (row !== null && on(row.feature) ? row.id : null);
  useEffect(() => {
    onBusy(part !== null);
    return () => onBusy(false);
  }, [part, onBusy]);

  // A screen reader hears where it is; nothing jumps when the closing opens.
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(part);
  useEffect(() => {
    if (shown.current === part) return;
    shown.current = part;
    heading.current?.focus({ preventScroll: true });
  }, [part]);

  const drafts = useDrafts(shop.id, place.day, STEPS);

  const go = (next: ClosingPart | null, from: ClosingPart | null = null, day = place.day) => {
    const to = { on: today, day, part: next };
    setMoved({ ...to, from });
    if (backTo === undefined) remember(to);
    setCorrecting(null);
    setFailed(null);
    setAsking(false);
  };

  const current = place.day === today;
  const header = (title: string, detail: string, status: ReactNode) => (
    <header className="flex min-h-18 shrink-0 items-center gap-2 border-b border-line bg-surface px-4 py-1 max-sm:min-h-16 max-sm:gap-1 max-sm:px-1 max-sm:py-0 low:min-h-16 low:py-0">
      {part !== null && <HeaderKey icon={<ArrowLeft className="size-6" aria-hidden />} label="Pasos" onPress={() => void leave(() => go(null))} />}
      {backTo !== undefined ? (
        part === null && <BackToOwner href={backTo} label="Volver al cierre" settle={settle} leave={leaveTo} />
      ) : (
        onLeave &&
        (part === null || tillOn) && (
          <HeaderKey
            icon={part === null ? <ArrowLeft className="size-6" aria-hidden /> : <ShoppingCart className="size-6" aria-hidden />}
            label={tillOn ? "Volver a la venta" : "Volver"}
            onPress={() => void leave(onLeave)}
          />
        )
      )}
      <div className="min-w-0 flex-1 px-2 max-sm:px-1">
        <h1 ref={heading} tabIndex={-1} className="text-2xl leading-7 font-bold outline-none max-sm:text-lg max-sm:leading-5">
          {title}
        </h1>
        <p className="num truncate text-ink-muted max-sm:text-sm">{detail}</p>
      </div>
      {demo && (
        <p data-demo-tag className="shrink-0 rounded-tag border border-field px-2 text-sm font-semibold max-sm:hidden">
          Demo
        </p>
      )}
      {status}
    </header>
  );
  const where = `${shop.name}, ${longDay(place.day)}`;

  const stored = useTillStored(shop.id, !sales.online || sales.offline || outbox.status.offline);

  if (info === null) {
    return (
      <>
        {header("Cerrar tienda", where, status)}
        <StepFrame>
          <p role="status" className="text-lg text-ink-muted">
            Aún no han llegado los datos de la tienda. Espera un momento.
          </p>
        </StepFrame>
      </>
    );
  }

  const entries = outbox.entries();
  const offline = !sales.online || sales.offline || outbox.status.offline;
  // The drawer says "Faltan" only on an answer of this moment.
  const connected = !offline && polledAt !== null && Math.abs(clock.now().getTime() - clock.wrongBy() - polledAt) < FRESH_MS;
  const day = mergedDay(info, place.day, entries, clock.wrongBy(), connected);
  const context: StepContext = { day, info, actor, current };
  const wordsOf = (s: AnyClosingStep, draft: unknown) => (draft === null || draft === undefined ? null : s.unsaved(draft));
  const typed = Object.fromEntries(STEPS.map((s, i) => [s.id, wordsOf(s, drafts[i])])) as Partial<Record<ClosingStepId, string | null>>;
  const read = (own: readonly Entry[], words: Partial<Record<ClosingStepId, string | null>>, from: ClosingInfo = info): Evening =>
    eveningOf(mergedDay(from, place.day, own, clock.wrongBy(), connected), { steps: switchedOn, actor, current, tillOn, now: clock.now(), entries: own, drafts: words });
  const evening = read(entries, typed);

  // -- what is typed, as it is at this moment -------------------------------

  const draftNow = (s: AnyClosingStep): unknown => {
    const parsed = s.draftSchema.safeParse(getBrowserDrafts().get(draftKey(shop.id, place.day, s.id)));
    return parsed.success ? parsed.data : null;
  };
  const wordsNow = (but?: ClosingPart) => Object.fromEntries(STEPS.filter((s) => s.id !== but).map((s) => [s.id, wordsOf(s, draftNow(s))])) as Partial<Record<ClosingStepId, string | null>>;

  // -- storing --------------------------------------------------------------

  /** Until the tablet has stored it. Only the frame says that it could not, and offers to try again. */
  const keep = <T,>(work: () => Promise<T>): Promise<T> =>
    work().catch((err: unknown) => {
      const text = err instanceof OutboxError ? err.message : new OutboxError("STORAGE").message;
      if (err instanceof OutboxError && err.code !== "STORAGE") {
        setFailed({ text });
        throw err;
      }
      return new Promise<T>((resolve, reject) => {
        setFailed({
          text,
          again: () => {
            setFailed(null);
            keep(work).then(resolve, reject);
          },
        });
      });
    });

  const finish = () => outbox.submit({ kind: "day_finish", payload: {}, label: { title: "Cerrar tienda", detail: longDay(place.day) }, day: place.day });

  /** Right behind the entry that leaves nothing missing. If it cannot be stored, "Terminar" is there. */
  const closeAfter = async (before: Evening, but?: ClosingPart) => {
    if (closesShop(before, read(outbox.entries(), wordsNow(but)))) await finish().catch(() => undefined);
  };

  const store = async (id: ClosingPart, entry: StepEntry, quietly: boolean): Promise<Entry> => {
    const before = read(outbox.entries(), wordsNow(id));
    const old = correcting !== null && correcting.event.kind === entry.kind ? correcting : null;
    const work = async (): Promise<Entry> => {
      if (old === null) return outbox.submit({ ...entry, day: place.day });
      await outbox.revise(old.id, entry.payload, entry.label);
      return outbox.entries().find((e) => e.id === old.id) ?? { ...old, state: "pending" };
    };
    const stored = await (quietly ? work() : keep(work));
    await closeAfter(before, id);
    setLit(id);
    setChanging(false);
    return stored;
  };

  /** Two taps on one key store one entry. */
  const submit = (id: ClosingPart, entry: StepEntry, quietly = false): Promise<Entry> => {
    const key = JSON.stringify([entry.kind, entry.payload]);
    const same = onItsWay.current.get(key);
    if (same) return same;
    const stored = store(id, entry, quietly).finally(() => onItsWay.current.delete(key));
    onItsWay.current.set(key, stored);
    return stored;
  };

  /** What is complete goes; what is not stays typed. */
  const flush = async (s: AnyClosingStep, when: "leaving" | "finishing") => {
    const draft = draftNow(s);
    const complete = draft === null ? [] : (s.flush?.(draft, when, context) ?? []);
    if (complete.length === 0) return;
    try {
      for (const entry of complete) await submit(s.id, entry, true);
      getBrowserDrafts().clear(draftKey(shop.id, place.day, s.id));
    } catch {
      // The draft is still there, and the step says "A medias".
    }
  };

  /** Nobody waits for it: a customer is standing there. */
  function leave(away: () => void) {
    away();
    if (step !== null && info !== null) void flush(step, "leaving");
  }

  const end = async () => {
    setBusy(true);
    try {
      for (const s of STEPS) if (switchedOn.includes(s.id)) await flush(s, "finishing");
      const now = read(outbox.entries(), wordsNow());
      if (now.missing.length > 0) setAsking(true);
      else if (now.finishedAt === null) await keep(finish);
    } finally {
      setBusy(false);
    }
  };

  const failure = failed && (
    <Notice tone="error" action={failed.again && <Button onClick={failed.again}>Probar otra vez</Button>}>
      {failed.text}
    </Notice>
  );

  // -- a step ---------------------------------------------------------------

  if (part !== null) {
    const number = evening.steps.findIndex((s) => s.id === part) + 1;
    const title = step ? STEP_WORDS[step.id].title : (row?.title ?? "");
    const props: PartProps = {
      ...context,
      submit: (entry) => submit(part, entry),
      openStep: (id) => leave(() => go(id, part)),
      onDone: () => go(place.from ?? null),
      say,
    };
    const doubt = step && entries.find((e) => e.event.kind === step.id && concerns(e, day.day) && (e.state === "question" || e.state === "refused") && e.id !== correcting?.id);
    const saveDraft = (draft: unknown) => {
      const key = draftKey(shop.id, place.day, part);
      if (draft === null) getBrowserDrafts().clear(key);
      else getBrowserDrafts().set(key, draft);
    };
    const draft = step ? drafts[STEPS.indexOf(step)] : null;
    // The public demo's way to fill the step: at the head of what is read, so that it takes no height from the pad.
    // Never over what is saved: the example would replace a total or a count somebody entered.
    const example = process.env.PUBLIC_DEMO === "1" && step?.demoDraft && draft === null && evening.steps.find((s) => s.id === step.id)?.status === "todo" && (
      <div className="flex shrink-0 items-center gap-3">
        <Button onClick={() => saveDraft(step.demoDraft?.(context))}>Poner un ejemplo</Button>
        <InEnglish>Fill in an example.</InEnglish>
      </div>
    );
    return (
      <>
        {header(title, `${number > 0 ? `Paso ${number} de ${evening.steps.length}. ` : ""}${where}`, status)}
        {step && !current && step.pastNote && <p className="num shrink-0 px-4 pt-3 text-lg text-ink-muted lg:px-6">{step.pastNote}</p>}
        {doubt ? (
          <DoubtFrame
            entry={doubt}
            now={clock.now()}
            onCorrect={() => setCorrecting(doubt)}
            onDone={() => {
              void closeAfter(evening, part);
              go(null);
            }}
          />
        ) : step ? (
          <FrameContext value={{ storing, notice: example ? <>{failure}{example}</> : failure }}>
            <step.Screen key={correcting?.id ?? "new"} {...props} draft={draft ?? null} saveDraft={saveDraft} correcting={correcting} />
          </FrameContext>
        ) : (
          row && (
            <FrameContext value={{ storing, notice: failure }}>
              <row.Screen {...props} />
            </FrameContext>
          )
        )}
      </>
    );
  }

  // -- the list -------------------------------------------------------------

  const closed = evening.finishedAt !== null;
  const doubted = evening.steps.find((s) => s.trouble !== null);
  const next = evening.steps.find((s) => evening.missing.includes(s.id));
  const waiting = outbox.unsent;
  const lead: FrameAction | undefined = doubted
    ? { label: doubted.trouble === "question" ? "Responder" : "Revisar", onPress: () => go(doubted.id) }
    : closed && !changing
      ? undefined
      : next
        ? { label: STEP_WORDS[next.id].verb, onPress: () => go(next.id) }
        : closed
          ? undefined
          : { label: "Terminar", onPress: () => void end(), busy };
  const back: FrameKey[] = onLeave && backTo === undefined ? [{ label: tillOn ? "Volver a la venta" : "Volver", onPress: onLeave }] : [];

  let act: ReactNode;
  if (asking && evening.missing.length > 0) {
    const half = STEPS.flatMap((s) => (typed[s.id] ? [`${STEP_WORDS[s.id].title}: ${typed[s.id]}.`] : []));
    act = (
      <ActColumn>
        <AskPanel
          question={`Falta: ${missingList(evening.missing)}. ¿Terminar así?`}
          text={half.length > 0 ? half.join(" ") : undefined}
          answers={[
            { label: "Volver", onPress: () => setAsking(false) },
            { label: "Terminar así", onPress: () => void keep(finish).then(() => setAsking(false), () => undefined) },
          ]}
          english="Something is missing. Finish anyway?"
        />
      </ActColumn>
    );
  } else if (closed && !changing) {
    act = (
      <ActColumn screen="closed" action={lead} keys={[{ label: "Cambiar algo", onPress: () => setChanging(true) }, ...(lead ? [] : back)]}>
        <div role="status">
          <h2 className="text-2xl font-bold">{current ? "Tienda cerrada" : `Terminado el ${shortDay(place.day)}`}</h2>
          <p className="num text-lg">{closedAtText(evening.finishedAt ?? "", place.day)}</p>
        </div>
        <p className="num mt-3 text-lg text-ink-muted">
          {waiting === 0
            ? "Todo enviado."
            : offline
              ? `${waiting === 1 ? "Queda 1 cosa" : `Quedan ${formatInt(waiting)} cosas`} por enviar. Se ${waiting === 1 ? "envía sola" : "envían solas"} cuando vuelva la conexión. Deja la tablet enchufada y el wifi encendido.`
              : doubted
                ? "Falta mirar una cosa."
                : "Se está enviando."}
        </p>
        <InEnglish className="mt-2">The shop is closed. Anything can still be changed.</InEnglish>
      </ActColumn>
    );
  } else {
    const nothing = evening.steps.length === 0;
    act = (
      <ActColumn screen={closed ? "changing" : "list"} action={lead} keys={!closed && next ? [{ label: "Terminar", onPress: () => void end(), disabled: busy }] : closed ? [{ label: "Listo", onPress: () => setChanging(false) }] : []}>
        <h2 className="text-2xl font-bold compact:text-lg">{closed ? closedHead(closedAtText(evening.finishedAt ?? "", place.day)) : nothing ? "¿Ya habéis cerrado?" : missingHead(evening.missing.length)}</h2>
        <p className="text-lg text-ink-muted compact:hidden">
          {closed
            ? "Lo que cambies se guarda igual."
            : nothing || !next
              ? "Toca Terminar cuando se haya ido el último cliente."
              : "Puedes salir cuando quieras: lo escrito se queda en la tablet."}
        </p>
        {!nothing && !closed && <InEnglish className="mt-2 compact:hidden">Close the shop step by step. Each one can be skipped.</InEnglish>}
      </ActColumn>
    );
  }

  const unfinished = onTablet && backTo === undefined && leftOver(info, entries, today, clock.wrongBy(), switchedOn, tillOn, chargedToday(chargedSince, today)).length > 0;
  return (
    <>
      {header(current || closed ? "Cerrar tienda" : `Terminar el ${shortDay(place.day)}`, where, status)}
      {/* On the list and on "Tienda cerrada" only: inside a step nothing may push what is being typed or counted. */}
      {prices}
      <StepFrame act={act}>
        {failure}
        <ClosingList packaged={unitGoods.length === 0 ? null : { total: unitGoods.length, counted: unitGoods.filter((p) => countedToday?.[p.id]).length }} thrown={{ lines: wasteLines(day.waste, entries), nameOf: (id) => products.find((p) => p.id === id)?.name ?? "Producto", actor }} day={day} evening={evening} current={current} lit={lit} onOpen={closed && !changing ? null : (id) => go(id)} onWaste={backTo === undefined ? onWaste : null} onMoney={backTo === undefined && onMoney ? () => onMoney(place.day) : null}>
          {backTo === undefined && (unfinished || !current) && (
            <SegmentedControl
              label="Día"
              size="lg"
              className="self-start"
              value={place.day}
              onChange={(day) => go(null, null, day)}
              options={[
                { value: today, label: `Hoy, ${shortDay(today)}` },
                { value: current ? info.previous_day : place.day, label: capital(shortDay(current ? info.previous_day : place.day)) },
              ]}
            />
          )}
          {day.state === "closed" && !closed && <Notice tone="info">{current ? "Hoy la tienda no abre." : "Ese día la tienda no abría."} Si habéis abierto, cierra como siempre.</Notice>}
          {openTicket > 0 && (
            <Notice tone="warn">
              Hay un ticket sin cobrar de {formatEur(openTicket)}.{switchedOn.includes("cash_count") && " Cóbralo o vacíalo antes de contar el dinero."}
            </Notice>
          )}
          {offline && waiting > 0 && !(closed && !changing) && <Notice tone="warn">{offlineNote(stored)}</Notice>}
        </ClosingList>
      </StepFrame>
    </>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "Cerrada a las 21:40" */
const closedHead = (at: string) => `Cerrada ${at.charAt(0).toLowerCase()}${at.slice(1, -1)}`;

function HeaderKey({ icon, label, onPress }: { icon: ReactNode; label: string; onPress: () => void }) {
  return (
    <Button icon={icon} onClick={onPress} className="shrink-0 max-sm:size-16 max-sm:min-w-16 max-sm:px-0 low:size-16 low:min-w-16 low:px-0">
      <span className="max-sm:sr-only low:sr-only">{label}</span>
    </Button>
  );
}

/** The owner's way back. What he has just saved goes first, so that Cierre shows it. */
function BackToOwner({ href, label, settle, leave }: { href: string; label: string; settle: () => Promise<boolean>; leave: ReturnType<typeof useLeaveTill> }) {
  const [leaving, setLeaving] = useState(false);
  return (
    <ButtonLink
      href={href}
      aria-busy={leaving || undefined}
      icon={<ArrowLeft className="size-6" aria-hidden />}
      className="shrink-0 max-sm:size-16 max-sm:min-w-16 max-sm:px-0"
      onNavigate={(event) => {
        event.preventDefault();
        if (leaving) return;
        setLeaving(true);
        void Promise.race([settle().catch(() => false), new Promise((done) => setTimeout(done, SETTLE_MS))]).then(() => {
          setLeaving(false);
          leave(href)(event);
        });
      }}
    >
      <span className="max-sm:sr-only">{label}</span>
    </ButtonLink>
  );
}

/** A step opens on what the server asks about its entry, or on why it did not take it. */
function DoubtFrame({ entry, now, onCorrect, onDone }: { entry: Entry; now: Date; onCorrect: () => void; onDone: () => void }) {
  return (
    <StepFrame
      act={
        <ActColumn>
          <div className="flex flex-col gap-4">{entry.state === "question" ? <EntryQuestion entry={entry} onCorrect={onCorrect} onDone={onDone} takesFocus /> : <EntryRefusal entry={entry} onCorrect={onCorrect} onDone={onDone} />}</div>
        </ActColumn>
      }
    >
      <RowGroup title={entry.state === "question" ? "Falta una respuesta" : "No se pudo guardar"}>
        <AmountRow label={entry.label.title} hint={whenText(new Date(entry.event.occurred_at), now)} value={entry.label.detail} />
      </RowGroup>
    </StepFrame>
  );
}
