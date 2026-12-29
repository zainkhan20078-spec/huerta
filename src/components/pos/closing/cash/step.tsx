"use client";

import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { SlateSum } from "@/components/admin/sum/SlateSum";
import { InEnglish } from "@/components/demo/InEnglish";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { Button } from "@/components/ui/Button";
import { useTransient } from "@/hooks/useTransient";
import type { Sum } from "@/lib/admin/sum";
import { beyondPoll, cashSum, commaGuess, countPieces, openingOf, PIECES, standingMovements, type CashSum, type Shown } from "@/lib/closing/cash";
import { causes, drawerSum, eurSigned, pieceName, reasonLabel, verdict, whyNot, withoutBizum } from "@/lib/closing/cash-words";
import { closingDayAt, shortDay } from "@/lib/closing/closing-day";
import { padText } from "@/lib/closing/scale-words";
import { readTotal } from "@/lib/closing/scale-sales";
import { cn } from "@/lib/cn";
import { useFeatures } from "@/lib/features/client";
import { formatEur, sumEur, toCents } from "@/lib/money";
import { getBrowserSaleQueue } from "@/lib/offline/sale-queue";
import { saleItemTotal } from "@/lib/pos/sale-items";
import { useTill, type Till } from "../../till-context";
import { closingStep, type ClosingStepProps, type StepContext, type StepEntry } from "../closing-step";
import { ActColumn, AmountRow, RowGroup, StepFrame } from "../frame";
import { MoneyDialog } from "./MoneyDialog";

const TITLE = "Contar el dinero";
/** How long "Ver resultado" waits for the sales on their way. */
const SETTLE_MS = 3_000;
const UNKNOWN = "?";
const NOTHING = "nada";

/** A figure as said: absent = nobody yet, "?" = "No lo sé", "nada", or the pad's text. */
const DraftSchema = z.object({
  view: z.enum(["form", "pieces", "result", "leave"]),
  active: z.enum(["opening", "card", "bizum", "typed", "total"]),
  opening: z.string().optional(),
  card: z.string().optional(),
  bizum: z.string().optional(),
  typed: z.string().optional(),
  pieces: z.record(z.string(), z.string()),
  /** "Escribir el total" instead of the pieces. */
  total: z.string().optional(),
  byTotal: z.boolean(),
  counted_at: z.string().optional(),
  /** "Otra cantidad": what stays in the drawer. */
  leave: z.string().optional(),
  /** The result was on screen: then "Terminar" may store the count. */
  seen: z.object({ payload: z.record(z.string(), z.unknown()), detail: z.string() }).optional(),
});
type Draft = z.infer<typeof DraftSchema>;
type Field = Exclude<Draft["active"], "total">;

const empty = (): Draft => ({ view: "form", active: "card", pieces: {}, byTotal: typeof window !== "undefined" && window.innerWidth < 640 });

/** Euros; null = "No lo sé"; undefined = nobody has said. */
function said(text: string | undefined): number | null | undefined {
  if (text === UNKNOWN) return null;
  if (text === NOTHING) return 0;
  const cents = text === undefined ? null : readTotal(text);
  return cents === null ? undefined : cents / 100;
}

const countedOf = (draft: Draft): number | null => (draft.byTotal ? readTotal(draft.total ?? "") : countPieces(draft.pieces));

/** What the day as last received lacks of this tablet's sales, or has of those charged after the count. */
function mine(till: Till, day: string, current: boolean, countedAt: string): { notInDay: number; afterInDay: number } {
  const unsent = getBrowserSaleQueue()
    .unsentSales()
    .filter((s) => s.request.shop_id === till.shop.id && closingDayAt(new Date(Date.parse(s.request.sold_at) + till.clock.wrongBy())) === day)
    .map((s) => ({ at: Date.parse(s.request.sold_at), total: sumEur(s.request.items.map(saleItemTotal)) }));
  // An earlier day: everything this tablet charged since then is today's.
  if (!current) return { notInDay: sumEur(unsent.map((s) => s.total)), afterInDay: 0 };
  const counted = Date.parse(countedAt);
  const polled = till.polledAt ?? Date.now();
  return beyondPoll({ counted, polled, unsent, sinceCount: till.chargedSince(new Date(counted)).total, sincePoll: till.chargedSince(new Date(polled)).total });
}

const shownOf = (s: CashSum): Shown => ({ status: s.status, missing: s.missing, takings: s.takings, cash_in: s.cash_in, cash_out: s.cash_out, expected: s.expected, difference: s.difference, without_bizum: s.without_bizum });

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

function VerdictOf({ result, scale }: { result: Result; scale: boolean }) {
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
      {whyNot(result, scale).map((why) => (
        <p key={why} className={cn(bizum && "text-2xl font-bold")}>
          {why}
        </p>
      ))}
      {bizum && result.without_bizum !== null && <p className="num">{withoutBizum(result.without_bizum, result.counted)}</p>}
      <p className="text-ink-muted">{bizum ? "Lo contado se guarda; el resultado sale cuando se apunte." : "Lo contado se guarda."}</p>
    </div>
  );
}

function CashStep({ day, current, draft, saveDraft, correcting, submit, openStep, onDone }: ClosingStepProps<Draft>) {
  const till = useTill();
  const on = useFeatures();
  const [piece, setPiece] = useState<number>(5000);
  const [money, setMoney] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, say] = useTransient<string>(3_000);

  const scale = on("scale_sales");
  // The day as last received may not have a single ticket yet and the tablet have charged all morning.
  const sellsHere = on("till") || day.tickets.count > 0;
  const cash = day.cash.status === "none" ? null : day.cash;

  /** The form filled with a count that is there already: the Bizum is added, or a figure put right. */
  const fill = (from: NonNullable<typeof cash> | null): Draft => {
    const old = correcting?.event.kind === "cash_count" ? correcting.event.payload : null;
    const text = (eur: number | null | undefined) => (eur === null || eur === undefined ? undefined : padText(toCents(eur)));
    const source = old ?? from;
    if (!source) return empty();
    const active: Field = source.card_total === null ? "card" : "bizum";
    return {
      view: "form",
      active,
      pieces: {},
      byTotal: true,
      total: text(source.counted),
      opening: text(source.opening_float),
      card: text(source.card_total),
      bizum: text(source.bizum_total),
      typed: text(old?.typed_takings),
      counted_at: source.counted_at,
      leave: text(source.float_left),
    };
  };

  // The first count ever starts where nothing can be filled in.
  const form: Draft = draft ?? { ...fill(null), ...(day.float.counted_before || correcting !== null ? {} : { active: "opening" as const }) };
  const set = (to: Partial<Draft>) => saveDraft({ ...form, seen: undefined, ...to });

  if (draft === null && cash !== null && correcting === null) {
    return (
      <StepFrame
        act={
          <ActColumn screen="saved" keys={[{ label: "Corregir", onPress: () => saveDraft(fill(cash)) }]}>
            <div className="flex flex-col gap-3">
              <VerdictOf result={cash} scale={scale} />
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

  // -- the figures -----------------------------------------------------------

  const float = day.float;
  const left = openingOf(float);
  // Nobody knows what was left: not asked again, and said on top.
  const unknownFloat = float.counted_before && left === null;
  const opening = form.opening !== undefined ? said(form.opening) : (left ?? (unknownFloat ? null : undefined));
  const card = said(form.card);
  const bizum = form.bizum !== undefined ? said(form.bizum) : sellsHere ? day.tickets.bizum : undefined;
  const typedNeeded = !scale && !sellsHere && day.booking === null;
  const typed = typedNeeded ? said(form.typed) : null;
  const counted = countedOf(form);
  const missing = [
    opening === undefined && "el dinero al abrir",
    typedNeeded && typed === undefined && "el total cobrado",
    card === undefined && "la tarjeta",
    bizum === undefined && "el Bizum",
    counted === null && "el dinero contado",
  ].filter((m): m is string => m !== false);

  const figures = { opening_float: opening ?? null, card_total: card ?? null, bizum_total: bizum ?? null, counted: (counted ?? 0) / 100, typed_takings: typed };
  const countedAt = form.counted_at ?? new Date().toISOString();
  const result = cashSum(figures, { day, ...mine(till, day.day, current, countedAt) });
  const takings = result.takings === null ? null : toCents(result.takings);

  const usual = float.amount ?? (typeof opening === "number" ? opening : null);
  const leave = form.leave !== undefined ? (said(form.leave) ?? null) : usual;
  const tooMuch = leave !== null && toCents(leave) > (counted ?? 0) && form.leave !== undefined;
  const stays = leave === null ? null : Math.min(toCents(leave), counted ?? 0) / 100;

  const payloadOf = (changeLeft: number | null) => ({
    opening_float: figures.opening_float,
    card_total: figures.card_total,
    bizum_total: figures.bizum_total,
    float_left: changeLeft,
    counted: figures.counted,
    counted_at: countedAt,
    ...(typedNeeded ? { typed_takings: typed } : {}),
    shown: shownOf(result),
  });
  const detail = `contado ${formatEur(figures.counted)}`;

  const save = async () => {
    await submit(entryOf(payloadOf(stays), detail));
    saveDraft(null);
    onDone();
  };

  const see = async () => {
    setBusy(true);
    // The sales on their way first, so that the server has them when it has the count.
    if (till.sales.pendingCount > 0 && !till.sales.offline) await Promise.race([till.settle().catch(() => false), new Promise((done) => setTimeout(done, SETTLE_MS))]);
    setBusy(false);
    saveDraft({ ...form, view: "result", counted_at: countedAt, seen: { payload: payloadOf(null), detail } });
  };
  // Typed on the pad a figure may be any size, so that a missing comma can be seen: only here is it too much.
  const tooBig = [figures.opening_float, figures.card_total, figures.bizum_total, figures.typed_takings, figures.counted].some((eur) => (eur ?? 0) > 10_000);
  const resultKey = { label: "Ver resultado", waitsFor: reason ?? (missing.length > 0 ? `Falta: ${missing.join(", ")}.` : tooBig ? "Como mucho 10.000 €." : null), busy, onPress: () => void see() };

  // -- the result ------------------------------------------------------------

  if (form.view === "result" && missing.length === 0) {
    const green = stays === null ? "Guardar" : toCents(stays) === counted && toCents(leave ?? 0) > counted ? "Guardar y dejar todo" : `Guardar y dejar ${formatEur(stays)}`;
    return (
      <StepFrame act={<ActColumn screen="result" action={{ label: green, waitsFor: tooMuch ? `Se han contado ${formatEur(figures.counted)}: no se puede dejar más.` : null, onPress: () => void save() }}>
            <div className="flex flex-col gap-3">
              <VerdictOf result={result} scale={scale} />
              <div className="grid grid-cols-2 gap-2">
                <Button size="lg" onClick={() => set({ view: form.byTotal ? "form" : "pieces" })}>Contar otra vez</Button>
                <Button size="lg" onClick={() => setMoney(true)}>{result.status === "over" ? "Apuntar dinero metido" : "Apuntar un pago"}</Button>
              </div>
              <p className="num text-lg">
                {stays === null ? "No se sabe cuánto cambio se deja. Mañana no se podrá comprobar." : `Se dejan ${formatEur(stays)} de cambio y se sacan ${formatEur(((counted ?? 0) - toCents(stays)) / 100)}.`}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button size="lg" onClick={() => saveDraft({ ...form, view: "form" })}>Corregir</Button>
                <Button size="lg" onClick={() => saveDraft({ ...form, view: "leave" })}>Otra cantidad</Button>
              </div>
              {till.sales.failedCount > 0 && <p className="font-semibold">Hay ventas sin enviar que el servidor ha rechazado.</p>}
            </div>
          </ActColumn>}>
        <SumOf result={result} scale={scale} till={sellsHere} />
        {money && <MoneyDialog onClose={() => setMoney(false)} say={say} />}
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
            action={{ label: "Ver resultado", waitsFor: tooMuch ? `Se han contado ${formatEur(figures.counted)}: no se puede dejar más.` : null, onPress: () => saveDraft({ ...form, view: "result" }) }}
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
    const type = (to: string) => set({ pieces: { ...form.pieces, [piece]: to }, counted_at: new Date().toISOString() });
    return (
      <StepFrame
        wide
        act={
          <ActColumn
            screen="pieces"
            figure={{ label: `${piece >= 500 ? "Billetes" : "Monedas"} de ${pieceName(piece)}`, value: text === "" ? "–" : formatEur(((countPieces({ [piece]: text }) ?? 0)) / 100), hint: text === "" ? undefined : text }}
            action={resultKey}
          >
            <NumberPad kind="units" plus value={text} onChange={type} next={() => setPiece(PIECES[Math.min(at + 1, PIECES.length - 1)])} onRefused={say} />
          </ActColumn>
        }
      >
        <div className="grid grid-cols-5 gap-2 max-sm:grid-cols-3">
          {PIECES.map((p) => {
            const many = form.pieces[p] ?? "";
            return (
              <button
                key={p}
                type="button"
                aria-pressed={p === piece}
                onClick={() => setPiece(p)}
                ref={(element) => {
                  if (p === piece) element?.scrollIntoView({ block: "nearest" });
                }}
                className={cn("flex min-h-24 flex-col items-center justify-center rounded-key border-2 border-line bg-surface shadow-key select-none tall:lg:min-h-28", p === piece && "border-ink")}
              >
                <span className="text-lg font-semibold">{pieceName(p)}</span>
                <span className="num cartel text-3xl">{many === "" ? "–" : many}</span>
                <span className="num text-sm text-ink-muted">{many === "" ? " " : formatEur((countPieces({ [p]: many }) ?? 0) / 100)}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="num text-xl font-bold">Contado {counted === null ? "–" : formatEur(counted / 100)}</p>
          <div className="flex gap-2">
            <Button onClick={() => saveDraft({ ...form, view: "form" })}>Volver</Button>
            <Button onClick={() => set({ byTotal: true, view: "form" })}>Escribir el total</Button>
          </div>
        </div>
      </StepFrame>
    );
  }

  // -- the form --------------------------------------------------------------

  const field: Field | null = form.active === "total" ? null : form.active;
  const textOf = (field: Field) => {
    const t = form[field];
    return t === undefined || t === UNKNOWN || t === NOTHING ? "" : t;
  };
  const valueOf = (field: Field, amount: number | null | undefined) => (form[field] === NOTHING ? "Nada" : amount === null ? "No lo sé" : amount === undefined ? null : formatEur(amount));
  const amounts: Record<Field, number | null | undefined> = { opening, card, bizum, typed };
  const names: Record<Field, string> = { opening: "Dinero al abrir", card: "Tarjeta", bizum: "Bizum", typed: "Total del día, ya con descuentos" };
  const toCount = () => saveDraft(form.byTotal ? { ...form, active: "total" } : { ...form, view: "pieces" });
  const entered = field === null ? (form.total ?? "") : textOf(field);
  const type = (to: string) => (field === null ? set({ total: to, counted_at: new Date().toISOString() }) : set({ [field]: to === "" ? undefined : to }));
  const order: Field[] = [...(float.counted_before ? [] : (["opening"] as const)), ...(typedNeeded ? (["typed"] as const) : []), "card", "bizum"];
  const next = () => {
    if (field === null) return;
    const at = order.indexOf(field);
    if (at >= 0 && at < order.length - 1) saveDraft({ ...form, active: order[at + 1] });
    else toCount();
  };
  const guess = commaGuess(entered, takings);
  const row = (name: Field, hint?: string) => (
    <AmountRow
      label={names[name]}
      hint={hint}
      value={valueOf(name, amounts[name])}
      empty="sin apuntar"
      active={form.active === name}
      answers={name === "opening" || name === "typed" ? ["No lo sé"] : ["Nada", "No lo sé"]}
      onActivate={() => saveDraft({ ...form, active: name })}
      onAnswer={(answer) => set({ [name]: answer === "Nada" ? NOTHING : UNKNOWN })}
    />
  );
  const moved = day.movements.filter((m) => m.cancels === null && !day.movements.some((x) => x.cancels === m.id));
  const net = moved.reduce((sum, m) => sum + (m.direction === "in" ? 1 : -1) * toCents(m.amount), 0);

  return (
    <StepFrame
      act={
        <ActColumn
          screen="form"
          figure={{ label: field === null ? "Dinero contado" : names[field], value: readTotal(entered) === null ? "– €" : formatEur((readTotal(entered) ?? 0) / 100) }}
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
        {row("bizum", form.bizum === undefined && sellsHere ? "según los tickets" : undefined)}
        <AmountRow
          label="Dinero contado"
          value={counted === null ? null : formatEur(counted / 100)}
          empty="sin contar"
          active={field === null}
          onActivate={toCount}
        />
      </RowGroup>
      {form.byTotal && (
        <Button className="self-start" onClick={() => set({ byTotal: false, view: "pieces" })}>
          Contar por billetes y monedas
        </Button>
      )}
      {money && <MoneyDialog onClose={() => setMoney(false)} say={say} />}
      <InEnglish>Count the cash: what there should be, what there is, and the difference.</InEnglish>
    </StepFrame>
  );
}

/**
 * Public demo: the card's total and notes and coins so that 7,40 € are missing. Invented figures. A payment
 * noted then changes the sum before the visitor's eyes.
 */
function example({ day }: StepContext): Draft {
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
function finished(draft: Draft): StepEntry[] {
  return draft.seen ? [entryOf(draft.seen.payload, draft.seen.detail)] : [];
}

export const cashStep = closingStep<Draft>({
  id: "cash_count",
  draftSchema: DraftSchema,
  unsaved: (draft) => (draft.seen ? "falta guardar el recuento" : "falta contar el dinero"),
  flush: (draft, when) => (when === "finishing" ? finished(draft) : []),
  pastNote: "Cuenta solo si hoy no se ha cobrado ni pagado nada.",
  demoDraft: example,
  Screen: CashStep,
});
