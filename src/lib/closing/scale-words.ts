import type { Sum } from "@/lib/admin/sum";
import { formatEur } from "@/lib/money";
import { addDays, daysBetween, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";
import type { TillEvent, TillEventPayload } from "./events";
import type { AskWords, QuestionWords } from "./question-words";
import { takingsOf } from "./questions";

/**
 * The words of "Ventas de la balanza". About today's money, never about the machine; every key that settles
 * an amount names it; nobody is named, and no sentence says that somebody forgot. Client-safe.
 */

export interface Words {
  question: string;
  text?: string;
  sum?: Sum;
  note?: string;
  english?: string;
}

/** The closing's day and the day it is now. */
interface When {
  day: string;
  today: string;
}

const eur = (cents: number) => formatEur(cents / 100);
/** As the pad keeps a figure. */
export const padText = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

const dayName = (d: string) => `${WEEKDAY_NAMES_ES[weekdayOf(d)]} ${Number(d.slice(8, 10))}`;
/** "el sábado 26" */
export const dayOf = (d: string) => `el ${dayName(d)}`;
/** The day being closed: "hoy", or by its name when another day is closed. */
const closed = (w: When) => (w.day === w.today ? "hoy" : `el ${dayName(w.day)}`);
/** A day before it. "Ayer" is only the day before today. */
const earlier = (w: When, d: string) => (w.day === w.today && d === addDays(w.today, -1) ? "ayer" : `el ${dayName(d)}`);
const bare = (name: string) => name.replace(/^el /, "");
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "del sábado 26", "de ayer". */
const of = (name: string) => (name.startsWith("el ") ? `del ${name.slice(3)}` : `de ${name}`);

export const NO_TOTAL = "Falta el total.";
export const missingScale = (no: number) => `Falta la balanza ${no}.`;
export const ZERO = "0,00 € no es un total. Si no se ha usado, toca «Hoy no se usó».";
export const scaleName = (no: number) => `Balanza ${no}`;

export const CORRECT = "Corregir";
export const NO_CORRECT = "No, corregir";
export const UNUSED = "Hoy no se usó";
export const YES_TODAYS = "Sí, es el de hoy";
export const ONCE = "Sí, contarlo una vez";
export const TWO = "No, son dos";
export const IT_IS_RIGHT = "Está bien";
export const NOTHING_SOLD = "No ha vendido nada";
export const OTHER_DAYS = "Otros días";
export const NOT_CLEARED = "No, o no lo sé";
export const yesItIs = (cents: number) => `Sí, ${eur(cents)}`;
export const noItIs = (cents: number) => `No, son ${eur(cents)}`;

export const nothingSold = (w: When): Words => ({
  question: `${capital(closed(w))} no se ha usado ninguna balanza. ¿La tienda no ha vendido nada?`,
});

export function repeat(w: When, cents: number, twin: { day: string; scale_no: number }, scale: number): Words {
  const whose = twin.scale_no === scale ? `lo ${of(earlier(w, twin.day))}` : `lo de la balanza ${twin.scale_no} ${earlier(w, twin.day)}`;
  return {
    question: `${eur(cents)} es justo ${whose}. ¿Es el papel ${of(closed(w))}?`,
    english: "That is exactly an earlier total. Is this today's slip?",
  };
}

export const samePaper = (a: number, b: number, cents: number): Words => ({
  question: `Las balanzas ${a} y ${b} dan lo mismo: ${eur(cents)}. ¿Es el mismo papel?`,
});

export function farFromUsual(kind: "higher" | "lower", cents: number, other: number | undefined, scale: number | null): Words {
  const who = scale === null ? "" : `Balanza ${scale}: `;
  const than = kind === "higher" ? "más" : "menos";
  return {
    question: `${who}${eur(cents)} es mucho ${than} que un día normal.${other === undefined ? "" : ` ¿Son ${eur(other)}?`}`,
  };
}

export function notReset(w: When, last: string, total: number, off: { no: number; total: number; before: number }[], used: { no: number; total: number }[]): Words {
  const before = earlier(w, last);
  const amount = total - off.reduce((sum, s) => sum + s.before, 0);
  const lines = used.map((s) => ({ label: used.length > 1 ? scaleName(s.no) : "Total del papel", value: eur(s.total) }));
  return {
    question: `¿Este total lleva también lo ${of(before)}?`,
    sum: {
      terms: [
        ...lines.map((l, i) => ({ ...l, sign: i === 0 ? ("" as const) : ("+" as const) })),
        ...off.map((s) => ({ label: used.length > 1 ? `${capital(bare(before))}, balanza ${s.no}` : capital(bare(before)), sign: "−" as const, value: eur(s.before) })),
      ],
      result: { label: capital(bare(closed(w))), value: eur(amount).replace(/\s€$/, ""), unit: "€" },
    },
    english: "Does this total still hold yesterday's sales?",
  };
}

export function skippedDay(w: When & { missing: string[] }, amount: number, total: number, before: number, last: string): Words {
  const [first] = w.missing;
  const question =
    w.missing.length === 1
      ? `${capital(earlier(w, first))} no tiene total. ¿Este lleva también lo ${of(earlier(w, first))}?`
      : `No hay total desde ${earlier(w, first)}. ¿Este lleva también lo de esos días?`;
  return {
    question,
    ...(before === 0
      ? {}
      : {
          sum: {
            terms: [
              { label: "Total del papel", sign: "" as const, value: eur(total) },
              { label: capital(bare(earlier(w, last))), sign: "−" as const, value: eur(before) },
            ],
            result: { label: "Queda", value: eur(amount).replace(/\s€$/, ""), unit: "€" },
          },
        }),
  };
}

export const yesSince = (w: When & { missing: string[] }, cents: number) =>
  w.missing.length === 1 ? `Sí, ${bare(earlier(w, w.missing[0]))} y ${bare(closed(w))}: ${eur(cents)}` : `Sí, desde ${earlier(w, w.missing[0])}: ${eur(cents)}`;
export const noOnlyToday = (w: When, cents: number) => `No, solo ${closed(w)}: ${eur(cents)}`;
export const yesToday = (w: When, cents: number) => `Sí: ${bare(closed(w))} son ${eur(cents)}`;
export const noToday = (w: When, cents: number) => `No: ${bare(closed(w))} son ${eur(cents)}`;

export const sinceWhen = (scale: number | null): Words => ({
  question: scale === null ? "¿Desde qué día lleva?" : `Balanza ${scale}: ¿desde qué día lleva?`,
});
export const OVER_A_WEEK = "Hace más de una semana";
export const onlyToday = (w: When) => `Solo ${closed(w)}`;
export const dayKey = (w: When, d: string) => (daysBetween(d, w.today) === 1 && w.day === w.today ? "Ayer" : `El ${dayName(d)}`);

export const yesCleared = (scales: number) => (scales === 1 ? "Sí, está borrado" : scales === 2 ? "Sí, las dos" : "Sí, todas");
export const allOrUnsure = (scales: number) => (scales === 2 ? "Las dos, o no lo sé" : "Varias, o no lo sé");
export const whichNotCleared = (): Words => ({ question: "¿Cuál falta?" });

export function cleared(w: When, takings: number, scales: number): Words {
  return {
    question: scales === 1 ? "¿Está ya borrado el total en la balanza?" : scales === 2 ? "¿Están ya borradas las dos?" : "¿Están ya borradas todas?",
    text: `Si no, ${scales === 1 ? "bórralo" : "bórralas"} ahora. Aquí ya está apuntado: ${eur(takings)}.`,
    note: `Si no lo sabes no pasa nada: ${w.day === w.today ? "mañana" : "otro día"} se mira con el total nuevo.`,
    english: "Has it been deleted on the scale?",
  };
}

// ---------------------------------------------------------------------------
// A question that comes back from the server, or that only its rules raise: the keys change the entry itself.
// ---------------------------------------------------------------------------

type Payload = TillEventPayload<"scale_sales">;
type Scale = Payload["scales"][number];
type Answers = NonNullable<Payload["answers"]>;

const payloadOf = (event: Pick<TillEvent, "kind" | "payload">) => (event.kind === "scale_sales" ? (event.payload as Payload) : null);
const answered = (p: Payload, answers: Answers): Payload => ({ ...p, answers: { ...p.answers, ...answers } });
const withScale = (p: Payload, no: number, to: object): Payload => ({ ...p, scales: p.scales.map((s) => (s.scale_no === no ? ({ ...s, ...to } as Scale) : s)) });
const printed = (p: Payload) => p.scales.reduce((sum, s) => sum + ("printed_total" in s ? Math.round(s.printed_total * 100) : 0), 0);
const num = (v: unknown) => Math.round(Number(v) * 100);
const str = (v: unknown) => String(v);

/** The entry's day is not in the payload: the words name it from the data, else "ese día". */
function build(make: (payload: Payload, data: Record<string, unknown>, info: Parameters<QuestionWords>[2]) => AskWords): QuestionWords {
  return (data, event, info) => {
    const payload = payloadOf(event);
    return payload && make(payload, data, info);
  };
}

const takings = (p: Payload, info: Parameters<QuestionWords>[2]) => (info ? Math.round(takingsOf(p, info) * 100) : printed(p));

const far = (kind: "higher" | "lower") =>
  build((p, data, info) => {
    const cents = data.takings === undefined ? takings(p, info) : num(data.takings);
    return {
      question: farFromUsual(kind, cents, undefined, null).question,
      answers: [
        { label: CORRECT, then: "form" },
        { label: `Está bien: ${eur(cents)}`, payload: answered(p, kind === "higher" ? { much_higher: "yes" } : { much_lower: "yes" }) },
      ],
    };
  });

export const SCALE_QUESTION_WORDS = {
  replace: build((p, data, info) => {
    const saved = data.takings === null || data.takings === undefined ? null : num(data.takings);
    return {
      question: saved === null ? "Ese día ya hay un total guardado. ¿Cuál vale?" : `Ese día ya hay un total: ${eur(saved)}. ¿Cuál vale?`,
      answers: [
        { label: saved === null ? "El guardado" : `El guardado, ${eur(saved)}`, then: "remove" },
        { label: `Este, ${eur(takings(p, info))}`, payload: { ...p, replaces: str(data.booking_id) } },
      ],
    };
  }),
  mixed: build((p, _data, info) => ({
    question: "Ese día la tablet también vendió. ¿Lo de la balanza son otras ventas?",
    answers: [
      { label: `Sí, son otras: ${eur(takings(p, info))}`, payload: answered(p, { mixed: "different_sales" }) },
      { label: "No, es lo mismo", then: "remove" },
    ],
  })),
  skipped_day: build((p, data, info) => {
    const day = str(data.day);
    const name = `el ${dayName(day)}`;
    const amount = eur(takings(p, info));
    return {
      question: `${capital(name)} no tiene total. ¿Este lleva también lo ${of(name)}?`,
      answers: [
        { label: `Sí, desde ${name}: ${amount}`, payload: { ...p, day_from: day } },
        { label: `No, es de un solo día: ${amount}`, payload: answered(p, { skipped_day: "only_today" }) },
      ],
    };
  }),
  not_reset: build((p, data, info) => {
    const no = Number(data.scale_no);
    const name = `el ${dayName(str(data.day))}`;
    const yes = withScale(p, no, { deducts: true, deducts_day: str(data.day) });
    const nope = answered(withScale(p, no, { deducts: false, deducts_day: undefined }), { includes_previous: "only_today" });
    // Where the paper is smaller than the last total it cannot hold it.
    const can = data.today !== null;
    return {
      question: `¿Este total lleva también lo ${of(name)}?`,
      ...(can
        ? {
            sum: {
              terms: [
                { label: "Total del papel", sign: "" as const, value: eur(num(data.printed_total)) },
                { label: capital(bare(name)), sign: "−" as const, value: eur(num(data.previous_total)) },
              ],
              result: { label: "Ese día", value: eur(num(data.today)).replace(/\s€$/, ""), unit: "€" },
            },
          }
        : {}),
      answers: can
        ? [
            { label: `Sí: son ${eur(takings(yes, info))}`, payload: yes },
            { label: `No: son ${eur(takings(nope, info))}`, payload: nope },
          ]
        : [
            { label: CORRECT, then: "form" },
            { label: `No: son ${eur(takings(nope, info))}`, payload: nope },
          ],
    };
  }),
  includes_previous: build((p, data) => {
    const name = `el ${dayName(str(data.last_day))}`;
    const whole = num(data.takings);
    return {
      question: `¿Este total lleva también lo ${of(name)}?`,
      // "Sí" takes the last total off: that is said at the form, scale by scale.
      answers: [
        { label: CORRECT, then: "form" },
        { label: `No: son ${eur(whole)}`, payload: answered(p, { includes_previous: "only_today" }) },
      ],
    };
  }),
  repeat: build((p, data) => {
    const total = eur(num(data.total));
    return {
      question: `${total} es justo lo del ${dayName(str(data.same_as_day))}, balanza ${Number(data.same_as_scale)}. ¿Es otro papel?`,
      answers: [
        { label: CORRECT, then: "form" },
        { label: `Sí, es otro: ${total}`, payload: answered(p, { repeat: "yes_today" }) },
      ],
    };
  }),
  scale_missing: build((p, data) => {
    const no = Number(data.scale_no);
    return {
      question: `Falta la balanza ${no}. ¿Se ha usado ese día?`,
      answers: [
        { label: "No se usó", payload: { ...p, scales: [...p.scales, { scale_no: no, unused: true as const }] } },
        { label: "Ya no está en la tienda", payload: answered(p, { scale_missing: "gone" }) },
      ],
      quiet: { label: "Poner su total", then: "form" },
    };
  }),
  much_higher: far("higher"),
  much_lower: far("lower"),
  unexplained: build((p) => ({
    question: "Los productos no llegan a lo que dice el papel.",
    answers: [
      { label: "Seguir mirando", then: "form" },
      { label: "Guardar así", payload: answered(p, { unexplained: "accept" }) },
    ],
  })),
  later_total: build((p, data) => {
    const later = `el ${dayName(str(data.later_day))}`;
    const mine = `el ${dayName(str(data.day))}`;
    const [theirs, total] = [num(data.later_total), num(data.total)];
    return {
      question: `${capital(later)} ya tiene un total: ${eur(theirs)}. ¿Lleva también estos ${eur(total)} ${of(mine)}?`,
      answers: [
        { label: `Sí: ${bare(later)} son ${eur(theirs - total)}`, payload: answered(p, { later_total: "includes_this" }) },
        { label: `No: ${bare(later)} son ${eur(theirs)}`, payload: answered(p, { later_total: "only_its_own" }) },
      ],
    };
  }),
} satisfies Record<string, QuestionWords>;

/** Said to the owner before a total is changed. null = it has no products; `count` null = it could not be asked. */
export function productsAtStake(count: number | null): string | null {
  if (count === 0) return null;
  if (count === null) return "Si este total tiene productos apuntados y lo cambias, hay que guardarlos otra vez en Cierre.";
  const [products, them, stay] = count === 1 ? ["1 producto apuntado", "guardarlo", "sigue relleno"] : [`${count} productos apuntados`, "guardarlos", "siguen rellenos"];
  return `Este total tiene ${products}. Si lo cambias, hay que ${them} otra vez en Cierre, donde ${stay}.`;
}
