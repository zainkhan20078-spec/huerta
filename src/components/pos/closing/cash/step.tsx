"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { SlateSum } from "@/components/admin/sum/SlateSum";
import { InEnglish } from "@/components/demo/InEnglish";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { Button } from "@/components/ui/Button";
import { useTransient } from "@/hooks/useTransient";
import type { Sum } from "@/lib/admin/sum";
import { beyondPoll, careful, commaGuess, countPieces, openingOf, PIECES, standingMovements, type CashSum } from "@/lib/closing/cash";
import {
  CashDraftSchema, countAgain, countPayload, emptyForm, formOf, nextField, NOTHING, ownSum, readForm, said, sayCounted, sayFigure, sayOthers, UNKNOWN,
  type CashDraft, type CashField, type OwnSales,
} from "@/lib/closing/cash-form";
import { asksOfOthers, causes, drawerSum, eurSigned, howMany, pieceName, reasonLabel, verdict, whyNot, withoutBizum } from "@/lib/closing/cash-words";
import { closingDayAt, shortDay } from "@/lib/closing/closing-day";
import { padText } from "@/lib/closing/scale-words";
import { readTotal } from "@/lib/closing/scale-sales";
import type { CashResult } from "@/lib/closing/types";
import type { CountPreview } from "@/lib/offline/outbox";
import { cn } from "@/lib/cn";
import { useFeatures } from "@/lib/features/client";
import { formatEur, formatInt, sumEur, toCents } from "@/lib/money";
import { getBrowserSaleQueue } from "@/lib/offline/sale-queue";
import { padShown, padValue } from "@/lib/pos/pad";
import { saleItemTotal } from "@/lib/pos/sale-items";
import { useTill, type Till } from "../../till-context";
import { closingStep, type ClosingStepProps, type StepContext, type StepEntry } from "../closing-step";
import { ActColumn, AmountRow, RowGroup, StepFrame } from "../frame";
import { MoneyDialog } from "./MoneyDialog";
import { SilentQuestion } from "./SilentQuestion";

const TITLE = "Contar el dinero";
/** How long "Ver resultado" waits for the sales on their way. */
const SETTLE_MS = 3_000;
/** How often the result on the screen is asked again: another tablet may send something meanwhile. */
const ASK_AGAIN_MS = 5_000;

const empty = (): CashDraft => emptyForm(typeof window !== "undefined" && window.innerWidth < 640);

/** What the day as last received lacks of this tablet's sales, or has of those charged after the count. For the tablet's own sum. */
function ownSales(till: Till, day: StepContext["day"], current: boolean, countedAt: string): OwnSales {
  // The page may open on this step: what is in the tablet's storage only the browser knows.
  if (typeof window === "undefined") return { notInDay: 0, afterInDay: 0, bizum: { notInDay: 0, afterInDay: 0 } };
  const counted = Date.parse(countedAt);
  const polled = till.polledAt ?? Date.now();
  const unsent = getBrowserSaleQueue()
    .unsentSales()
    .filter((s) => s.request.shop_id === till.shop.id && closingDayAt(new Date(Date.parse(s.request.sold_at) + till.clock.wrongBy())) === day.day)
    .map((s) => ({ at: Date.parse(s.request.sold_at), total: sumEur(s.request.items.map(saleItemTotal)), bizum: s.request.payment_method === "bizum" }));
  const [sinceCount, sincePoll] = [till.chargedSince(new Date(counted)), till.chargedSince(new Date(polled))];
  const of = (what: "total" | "bizum") => {
    const mine = unsent.filter((s) => what === "total" || s.bizum);
    // An earlier day: everything this tablet charged since then is today's.
    return current ? beyondPoll({ counted, polled, unsent: mine, sinceCount: sinceCount[what], sincePoll: sincePoll[what] }) : { notInDay: sumEur(mine.map((s) => s.total)), afterInDay: 0 };
  };
  const own = { ...of("total"), bizum: of("bizum") };
  // The same count as the server has: it knows what came after it, from every tablet and on every day.
  const same = day.cash.status !== "none" && Math.abs(Date.parse(day.cash.counted_at) - counted - till.clock.wrongBy()) < 1_000 ? day.cash : null;
  return same ? { ...own, afterInDay: same.after_count?.total ?? 0 } : own;
}

const entryOf = (payload: object, detail: string): StepEntry => ({ kind: "cash_count", payload, label: { title: TITLE, detail } }) as StepEntry;

type Result = Pick<CashSum, "status" | "missing" | "previous_day" | "takings_from" | "opening_float" | "takings" | "card_total" | "bizum_total" | "cash_in" | "cash_out" | "expected" | "counted" | "difference" | "without_bizum">;

/** The sum on slate, and under it what was counted against it. */
function SumOf({ result, scale, till }: { result: Result; scale: boolean; till: boolean }) {
  const top = drawerSum(result);
  const rest = drawerSum({ ...result, bizum_total: result.bizum_total ?? 0, expected: result.without_bizum });
  const sum = top ?? rest;
  const sums: Sum[] = sum ? [top ? sum : { ...sum, terms: sum.terms.filter((t) => t.label !== "Bizum"), result: { ...sum.result, label: "Sin los Bizum" } }] : [];
  if (top && result.difference !== null) {
    const off = toCents(result.difference);
    sums.push({
      terms: [
        { label: "Contado", sign: "", value: formatEur(result.counted).replace(/\s€$/, "") },
        { label: "Debería haber", sign: "−", value: eurSigned(toCents(result.expected ?? 0)).replace(/\s€$/, "") },
      ],
      result: { label: off < 0 ? "Faltan" : off > 0 ? "Sobran" : "Cuadra", value: formatEur(Math.abs(off) / 100).replace(/\s€$/, ""), unit: "€" },
    });
  }
  return (
    <>
      {sums.length > 0 && <SlateSum label="La cuenta del dinero" sums={sums} />}
      {sums.length < 2 && <p className="num text-lg">Contado: {formatEur(result.counted)}</p>}
      {(result.status === "short" || result.status === "over") && <p className="text-ink-muted">{causes(result.status, { scale, till })}</p>}
    </>
  );
}

/** `asks`: the question under it says what is missing. */
function VerdictOf({ result, scale, asks = false }: { result: Result | null; scale: boolean; asks?: boolean }) {
  if (result === null) {
    return (
      <p role="status" className="text-2xl font-bold">
        Comprobando…
      </p>
    );
  }
  if (result.difference !== null) {
    const { text, amber } = verdict(result.difference);
    return (
      <p role="status" className={cn("num flex items-center gap-2 text-4xl font-bold", amber && "text-warn")}>
        {amber && <TriangleAlert className="size-8 shrink-0" aria-hidden />}
        {text}
      </p>
    );
  }
  const bizum = result.missing.length === 1 && result.missing[0] === "bizum";
  return (
    <div role="status" className="flex flex-col gap-1 text-lg">
      {!bizum && <p className="text-2xl font-bold">No se puede comprobar</p>}
      {(asks ? [] : whyNot(result, scale)).map((why) => (
        <p key={why} className={cn(bizum && "text-2xl font-bold")}>
          {why}
        </p>
      ))}
      {bizum && result.without_bizum !== null && <p className="num">{withoutBizum(result.without_bizum, result.counted)}</p>}
      {!asks && <p className="text-ink-muted">{bizum ? "Lo contado se guarda; el resultado sale cuando se apunte." : "Lo contado se guarda."}</p>}
    </div>
  );
}

function CashStep(props: ClosingStepProps<CashDraft>) {
  const { day, draft, saveDraft, correcting, submit } = props;
  const till = useTill();
  const on = useFeatures();
  const cash = day.cash.status === "none" ? null : day.cash;
  if (draft !== null || cash === null || correcting !== null) return <CountForm {...props} />;
  const scale = on("scale_sales");
  const sellsHere = on("till") || day.tickets.count > 0;
  /** Another version of the same count, with the answer. */
  const answer = async (used: boolean) => {
    const form = sayOthers(formOf(cash, till.clock.wrongBy()), used, new Date(), till.ownerSession);
    const reading = readForm(form, { day, sellsHere, scale });
    if (reading.missing.length > 0) return saveDraft(form);
    await submit(entryOf(countPayload(form, reading, form.counted_at ?? new Date().toISOString(), cash.float_left), `contado ${formatEur(cash.counted)}`));
  };
  const asks = asksOfOthers(cash);
  return (
    <StepFrame
      act={
        <ActColumn screen="saved" keys={[{ label: "Corregir", onPress: () => saveDraft(formOf(cash, till.clock.wrongBy())) }]}>
          <div className="flex flex-col gap-3">
            <VerdictOf result={cash} scale={scale} asks={asks} />
            {asksOfOthers(cash) && <SilentQuestion cash={cash} day={day.day} now={till.clock.now()} onAnswer={(used) => void answer(used)} />}
            {cash.float_left !== null && <p className="num text-lg">Se dejaron {formatEur(cash.float_left)} de cambio.</p>}
            {cash.after_count && <p className="num">Después de contar se cobraron {formatEur(cash.after_count.total)}. No entran en esta cuenta.</p>}
          </div>
        </ActColumn>
      }
    >
      <SumOf result={cash} scale={scale} till={sellsHere} />
    </StepFrame>
  );
}

function CountForm({ day, current, draft, saveDraft, correcting, submit, openStep, onDone }: ClosingStepProps<CashDraft>) {
  const till = useTill();
  const on = useFeatures();
  const [piece, setPiece] = useState<number>(5000);
  const [money, setMoney] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<{ about: string; said: CountPreview | null } | null>(null);
  const [reason, say] = useTransient<string>(3_000);

  const scale = on("scale_sales");
  // The day as last received may not have a single ticket yet and the tablet have charged all morning.
  const sellsHere = on("till") || day.tickets.count > 0;
  const cash = day.cash.status === "none" ? null : day.cash;
  const context = { day, sellsHere, scale };

  // An entry of this tablet that was refused opens the form with what it held.
  // One that the owner has taken back is counted anew.
  const old = correcting?.event.kind === "cash_count" && correcting.refusal?.code !== "CASH_COUNT_TAKEN_BACK" ? formOf(correcting.event.payload, 0) : null;
  const start = old ?? empty();
  const form: CashDraft = draft ?? { ...start, active: nextField(readForm(start, context), "none") };
  const set = (to: Partial<CashDraft>) => saveDraft({ ...form, seen: undefined, ...to });

  // -- the figures -----------------------------------------------------------

  const float = day.float;
  // Nobody knows what was left: not asked again, and said on top.
  const unknownFloat = float.counted_before && openingOf(float) === null;
  const reading = readForm(form, context);
  const { opening, card, bizum, typed, typedNeeded, counted, missing } = reading;
  const countedAt = form.counted_at ?? new Date().toISOString();
  // The tablet's own sum fills the form. Of the result it may say that it fits, never that something is missing or over.
  const own = ownSum(reading, day, ownSales(till, day, current, countedAt));
  const takings = own.takings === null ? null : toCents(own.takings);
  const countedEur = (counted ?? 0) / 100;

  const usual = float.amount ?? (typeof opening === "number" ? opening : null);
  const leave = form.leave !== undefined ? (said(form.leave) ?? null) : usual;
  const tooMuch = leave !== null && toCents(leave) > (counted ?? 0) && form.leave !== undefined;
  const stays = leave === null ? null : Math.min(toCents(leave), counted ?? 0) / 100;

  const payloadOf = (changeLeft: number | null, shown?: CashSum | CashResult) => countPayload(form, reading, countedAt, changeLeft, shown && shown.status !== "none" ? shown : undefined);
  const detail = `contado ${formatEur(countedEur)}`;

  // -- what the server makes of it. Only it has every ticket of every tablet, with its hour.
  const showsResult = form.view === "result" && missing.length === 0;
  const about = JSON.stringify([payloadOf(null), day.tickets, day.movements.map((m) => m.id), day.booking?.id, day.booking?.takings, float, till.outbox.unsent]);
  const ask = async (): Promise<CashResult | null> => {
    const said = await till.outbox.previewCount(day.day, payloadOf(null));
    setAsked({ about, said });
    return said?.result ?? null;
  };
  const askNow = useEffectEvent(ask);
  useEffect(() => {
    if (!showsResult) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let over = false;
    const again = async () => {
      await askNow();
      if (!over) timer = setTimeout(() => void again(), ASK_AGAIN_MS);
    };
    void again();
    return () => {
      over = true;
      if (timer) clearTimeout(timer);
    };
  }, [showsResult, about]);
  const answer = asked?.about === about ? asked : null;
  const theirs = answer?.said?.result;
  const counted_ = theirs !== undefined && theirs.status !== "none" ? theirs : null;
  const refused = answer?.said?.refused ?? null;
  const result: Result | null = answer === null ? null : (counted_ ?? careful(own, "no_connection"));
  const asks = asksOfOthers(counted_);

  const save = async () => {
    await submit(entryOf(payloadOf(stays, result === null ? careful(own, "no_connection") : (result as CashSum)), detail));
    saveDraft(null);
    onDone();
  };

  const see = async () => {
    setBusy(true);
    // What is on its way first, so that the server has it when it is asked.
    if (till.outbox.unsent > 0 && !till.sales.offline) await Promise.race([till.settle().catch(() => false), new Promise((done) => setTimeout(done, SETTLE_MS))]);
    const said = await ask();
    setBusy(false);
    saveDraft({ ...form, view: "result", counted_at: countedAt, seen: { payload: payloadOf(null, said ?? careful(own, "no_connection")), detail } });
  };
  // Typed on the pad a figure may be any size, so that a missing comma can be seen: only here is it too much.
  const tooBig = [opening, card, bizum, typed, countedEur].some((eur) => (eur ?? 0) > 10_000);
  const resultKey = { label: "Ver resultado", waitsFor: reason ?? (missing.length > 0 ? `Falta: ${missing.join(", ")}.` : tooBig ? "Como mucho 10.000 €." : null), busy, onPress: () => void see() };

  // -- the result ------------------------------------------------------------

  if (showsResult) {
    const green = stays === null ? "Guardar" : toCents(stays) === counted && toCents(leave ?? 0) > counted ? "Guardar y dejar todo" : `Guardar y dejar ${formatEur(stays)}`;
    return (
      <StepFrame act={<ActColumn screen="result" action={{ label: green, waitsFor: refused ?? (tooMuch ? `Se han contado ${formatEur(countedEur)}: no se puede dejar más.` : null), onPress: () => void save() }}>
            <div className="flex flex-col gap-3">
              {refused === null && <VerdictOf result={result} scale={scale} asks={asks} />}
              {asksOfOthers(counted_) && <SilentQuestion cash={counted_} day={day.day} now={till.clock.now()} onAnswer={(used) => saveDraft(sayOthers(form, used, new Date(), till.ownerSession))} />}
              {/* One thing at a time: while something is asked, this row waits. */}
              <div className={cn("grid grid-cols-2 gap-2", asks && "hidden")}>
                <Button size="lg" onClick={() => saveDraft(countAgain(form, result?.missing.includes("sold_meanwhile") ?? false))}>Contar otra vez</Button>
                <Button size="lg" onClick={() => setMoney(true)}>{result?.status === "over" ? "Apuntar dinero metido" : "Apuntar un pago"}</Button>
              </div>
              <p className="num text-lg">
                {stays === null ? "No se sabe cuánto cambio se deja. Mañana no se podrá comprobar." : `Se dejan ${formatEur(stays)} de cambio y se sacan ${formatEur(((counted ?? 0) - toCents(stays)) / 100)}.`}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button size="lg" onClick={() => saveDraft({ ...form, view: "form", active: "none" })}>Corregir</Button>
                <Button size="lg" onClick={() => saveDraft({ ...form, view: "leave" })}>Dejar otra cantidad</Button>
              </div>
              {till.sales.failedCount > 0 && <p className="font-semibold">Hay ventas sin enviar que el servidor ha rechazado.</p>}
            </div>
          </ActColumn>}>
        {result && <SumOf result={result} scale={scale} till={sellsHere} />}
        {money && <MoneyDialog day={day.day} onClose={() => setMoney(false)} say={say} />}
      </StepFrame>
    );
  }

  if (form.view === "leave") {
    return (
      <StepFrame
        act={
          <ActColumn
            screen="leave"
            figure={{ label: "Cambio que se deja", value: leave === null ? "No lo sé" : formatEur(leave) }}
            keys={[{ label: "No lo sé", onPress: () => saveDraft({ ...form, leave: UNKNOWN }) }]}
            action={{ label: "Ver resultado", waitsFor: tooMuch ? `Se han contado ${formatEur(countedEur)}: no se puede dejar más.` : null, onPress: () => saveDraft({ ...form, view: "result" }) }}
          >
            <NumberPad kind="eur" value={form.leave === undefined || form.leave === UNKNOWN ? "" : form.leave} onChange={(text) => saveDraft({ ...form, leave: text === "" ? undefined : text })} max={1_000_000} onRefused={say} />
          </ActColumn>
        }
      >
        <p className="text-xl font-bold">¿Cuánto cambio se deja?</p>
      </StepFrame>
    );
  }

  // -- notes and coins -------------------------------------------------------

  if (form.view === "pieces") {
    const at = PIECES.indexOf(piece as (typeof PIECES)[number]);
    const text = form.pieces[piece] ?? "";
    const type = (to: string) => saveDraft(sayCounted(form, { pieces: { ...form.pieces, [piece]: to } }, new Date()));
    return (
      <StepFrame
        wide
        act={
          <ActColumn
            screen="pieces"
            figure={{ label: howMany(piece), value: text === "" ? "–" : formatEur(((countPieces({ [piece]: text }) ?? 0)) / 100), hint: text === "" ? undefined : padShown(text) }}
            action={resultKey}
          >
            <NumberPad kind="units" plus value={text} onChange={type} next={() => setPiece(PIECES[Math.min(at + 1, PIECES.length - 1)])} onRefused={say} />
          </ActColumn>
        }
      >
        <div className="grid grid-cols-5 gap-2 max-sm:grid-cols-3">
          {PIECES.map((p) => {
            const many = form.pieces[p] ?? "";
            // Of a sum "25+9" the tile has what it comes to: the sum itself stands over the pad.
            const pieces = padValue(many, "units");
            return (
              <button
                key={p}
                type="button"
                aria-pressed={p === piece}
                onClick={() => setPiece(p)}
                ref={(element) => {
                  if (p === piece) element?.scrollIntoView({ block: "nearest" });
                }}
                className={cn("flex min-h-24 flex-col items-center justify-center rounded-key border-2 border-line bg-surface shadow-key select-none tall:lg:min-h-28", p === piece && "border-ink!")}
              >
                <span className="text-lg font-semibold">{pieceName(p)}</span>
                <span className="num cartel text-3xl">{pieces === null ? "–" : formatInt(pieces)}</span>
                <span className="num text-sm text-ink-muted">{many === "" ? " " : formatEur((countPieces({ [p]: many }) ?? 0) / 100)}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="num text-xl font-bold">Contado {counted === null ? "–" : formatEur(counted / 100)}</p>
          <div className="flex gap-2">
            <Button onClick={() => saveDraft({ ...form, view: "form" })}>Volver</Button>
            <Button onClick={() => set({ byTotal: true, view: "form", active: "total" })}>Escribir el total</Button>
          </div>
        </div>
      </StepFrame>
    );
  }

  // -- the form --------------------------------------------------------------

  const field: CashField | null = form.active === "total" || form.active === "none" ? null : form.active;
  const textOf = (field: CashField) => {
    const t = form[field];
    return t === undefined || t === UNKNOWN || t === NOTHING ? "" : t;
  };
  const valueOf = (field: CashField, amount: number | null | undefined) => (form[field] === NOTHING ? "Nada" : amount === null ? "No lo sé" : amount === undefined ? null : formatEur(amount));
  const amounts: Record<CashField, number | null | undefined> = { opening, card, bizum: reading.bizumByTickets ? own.bizum_total : bizum, typed };
  const names: Record<CashField, string> = { opening: "Dinero al abrir", card: "Tarjeta", bizum: "Bizum", typed: "Total del día, ya con descuentos" };
  const entered = field !== null ? textOf(field) : form.active === "total" ? (form.total ?? "") : "";
  const type = (to: string) => {
    if (form.active === "none") say("Toca primero lo que quieras cambiar.");
    else saveDraft(field === null ? sayCounted(form, { total: to }, new Date()) : sayFigure(form, field, to === "" ? undefined : to, new Date()));
  };
  /** The cursor of `from`, a form already filled in further. The count is on its own screen where notes and coins are counted. */
  const go = (from: CashDraft, to: CashDraft["active"]) => saveDraft({ ...from, active: to, view: to === "total" && !from.byTotal ? "pieces" : "form" });
  const toCount = () => go(form, "total");
  const next = () => go(form, nextField(reading, form.active));
  /** "Nada" and "No lo sé" are whole answers: the cursor goes on, so that the next figure does not take their place. */
  const answerWith = (name: CashField, said: string) => {
    const filled = sayFigure(form, name, said, new Date());
    go(filled, nextField(readForm(filled, context), name));
  };
  const guess = commaGuess(entered, takings);
  const row = (name: CashField, hint?: string) => (
    <AmountRow
      label={names[name]}
      hint={hint}
      value={valueOf(name, amounts[name])}
      empty="sin apuntar"
      active={form.active === name}
      answers={name === "opening" || name === "typed" ? ["No lo sé"] : ["Nada", "No lo sé"]}
      onActivate={() => saveDraft({ ...form, active: name })}
      onAnswer={(answer) => answerWith(name, answer === "Nada" ? NOTHING : UNKNOWN)}
    />
  );
  const moved = day.movements.filter((m) => m.cancels === null && !day.movements.some((x) => x.cancels === m.id));
  const net = moved.reduce((sum, m) => sum + (m.direction === "in" ? 1 : -1) * toCents(m.amount), 0);

  return (
    <StepFrame
      act={
        <ActColumn
          screen="form"
          figure={form.active === "none" ? { label: "Toca lo que quieras cambiar", value: "" } : { label: field === null ? "Dinero contado" : names[field], value: readTotal(entered) === null ? "– €" : formatEur((readTotal(entered) ?? 0) / 100) }}
          action={{ ...resultKey, waitsFor: guess !== null ? `${formatEur((readTotal(entered) ?? 0) / 100)} es mucho. ¿Son ${formatEur(guess / 100)}?` : resultKey.waitsFor }}
          keys={guess !== null ? [{ label: `Poner ${formatEur(guess / 100)}`, onPress: () => type(padText(guess)) }] : []}
        >
          <NumberPad kind="eur" plus value={entered} onChange={type} next={next} onRefused={say} />
        </ActColumn>
      }
    >
      {unknownFloat && float.day && <p className="text-lg font-semibold">No se sabe cuánto dinero quedó el {shortDay(float.day)}. Hoy no se puede comprobar. Cuenta igual y mañana ya saldrá.</p>}
      {!float.counted_before && cash === null && <p className="text-lg">¿Con cuánto dinero se abrió? Desde mañana se rellena solo.</p>}
      <RowGroup>
        {row("opening", float.counted_before && float.day ? `quedó el ${shortDay(float.day)}${(float.after_cash ?? 0) > 0 ? `, con ${formatEur(float.after_cash ?? 0)} cobrados después de contar` : ""}` : undefined)}
        {typedNeeded ? (
          row("typed")
        ) : day.booking === null && !sellsHere ? (
          <div className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1 text-lg font-semibold">Cobrado: falta el total de la balanza</span>
            <Button onClick={() => openStep("scale_sales")}>Ponerlo</Button>
          </div>
        ) : (
          <AmountRow label="Cobrado" hint={day.booking ? "total de la balanza" : "en la tablet"} value={takings === null ? null : formatEur(takings / 100)} empty="no se sabe" />
        )}
        <div className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-2">
          <span className="min-w-0 flex-1">
            <span className="text-lg font-semibold">Sacado o metido</span>
            {moved.length > 0 && <span className="block text-ink-muted">{moved.map((m) => reasonLabel(m.direction, m.reason).toLocaleLowerCase("es")).join(", ")}</span>}
          </span>
          <span className="num text-lg font-semibold">{moved.length === 0 ? "nada" : eurSigned(net, true)}</span>
          <Button onClick={() => setMoney(true)}>Apuntar</Button>
        </div>
        {row("card", "total del datáfono")}
        {row("bizum", reading.bizumByTickets ? "según los tickets" : undefined)}
        <AmountRow
          label="Dinero contado"
          value={counted === null ? null : formatEur(counted / 100)}
          empty="sin contar"
          active={form.active === "total"}
          onActivate={toCount}
        />
      </RowGroup>
      {form.byTotal && (
        <Button className="self-start" onClick={() => set({ byTotal: false, view: "pieces" })}>
          Contar por billetes y monedas
        </Button>
      )}
      {money && <MoneyDialog day={day.day} onClose={() => setMoney(false)} say={say} />}
      <InEnglish>Count the cash: what there should be, what there is, and the difference.</InEnglish>
    </StepFrame>
  );
}

/**
 * Public demo: the card's total and notes and coins so that 7,40 € are missing. Invented figures. A payment
 * noted then changes the sum before the visitor's eyes.
 */
function example({ day }: StepContext): CashDraft {
  const takings = toCents(day.booking?.takings ?? day.tickets.total);
  const card = Math.round(takings / 2);
  const bizum = day.tickets.count > 0 ? toCents(day.tickets.bizum) : 2_400;
  const opening = openingOf(day.float);
  const moved = standingMovements(day.movements).reduce((sum, m) => sum + (m.direction === "in" ? 1 : -1) * toCents(m.amount), 0);
  let left = Math.max(0, toCents(opening ?? 100) + takings - card - bizum + moved - 740);
  const pieces: Record<string, string> = {};
  for (const piece of PIECES.filter((p) => p <= 5_000)) {
    const many = Math.floor(left / piece);
    if (many > 0) pieces[piece] = String(many);
    left -= many * piece;
  }
  return {
    ...empty(),
    byTotal: false,
    pieces,
    ...(opening === null ? { opening: "100" } : {}),
    card: padText(card),
    ...(day.tickets.count > 0 ? {} : { bizum: padText(bizum) }),
    counted_at: new Date().toISOString(),
  };
}

/** "Terminar" with a count whose result was seen: it is stored, with the change to leave as nobody's. */
function finished(draft: CashDraft): StepEntry[] {
  return draft.seen ? [entryOf(draft.seen.payload, draft.seen.detail)] : [];
}

export const cashStep = closingStep<CashDraft>({
  id: "cash_count",
  draftSchema: CashDraftSchema,
  unsaved: (draft) => (draft.seen ? "falta guardar el recuento" : "falta contar el dinero"),
  flush: (draft, when) => (when === "finishing" ? finished(draft) : []),
  pastNote: "Cuenta solo si hoy no se ha cobrado ni pagado nada.",
  demoDraft: example,
  Screen: CashStep,
});
