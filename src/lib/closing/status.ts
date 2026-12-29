import { formatCount } from "@/lib/money";
import type { Entry } from "@/lib/offline/outbox";
import { cashProgress } from "./cash";
import { countsProgress } from "./count-draft";
import { concerns } from "./merge";
import { scaleSalesProgress } from "./scale-sales";
import type { ClosingDay, ClosingStepId, StepStatus } from "./types";

/**
 * How far an evening is: the one answer for the tablet, Cierre and the messages. Each step's own part is in its
 * owner's file. The tablet gives the merged day (merge.ts) and its entries; whoever reads the server's day
 * leaves the entries out. Pure and client-safe.
 */

/** What a step's own function says. `figure`: "5 de 8", "592,40 €"; null while there is nothing to say. */
export interface StepProgress {
  status: StepStatus;
  figure: string | null;
}

const PROGRESS: Record<ClosingStepId, (day: ClosingDay, hour?: { now: Date; tillOn: boolean }) => StepProgress> = {
  counts: countsProgress,
  scale_sales: scaleSalesProgress,
  cash_count: cashProgress,
};

/** Money follows the last sale; the shelf can be counted before the door shuts. */
export const AFTER_LAST_SALE: readonly ClosingStepId[] = ["scale_sales", "cash_count"];

export interface StepState extends StepProgress {
  id: ClosingStepId;
  /** Somebody has to do it: only then it can be missing. */
  needed: boolean;
  /** An entry of it the server asks about, or did not take. */
  trouble: "question" | "refused" | null;
  /** Saved on this tablet, not on the server yet. */
  unsent: boolean;
  /** It is the owner's to do. */
  owners: boolean;
}

export interface EveningOptions {
  /** The steps switched on in the shop, in order. */
  steps: readonly ClosingStepId[];
  actor: "staff" | "owner";
  /** false: an earlier day. */
  current: boolean;
  /** The shop sells on the tablet. */
  tillOn: boolean;
  /** The shop's time, on a screen where something is still to do: a count goes stale where the scale sells on. */
  now?: Date;
  /** This tablet's entries, in every state. */
  entries?: readonly Entry[];
  /** What is typed and not saved, in the step's words: "falta contar el dinero". */
  drafts?: Partial<Record<ClosingStepId, string | null>>;
}

export interface Evening {
  steps: StepState[];
  missing: ClosingStepId[];
  /** null = not closed. */
  finishedAt: string | null;
}

/** Whether the step is there at all. */
function isOffered(id: ClosingStepId, day: ClosingDay, { actor, current, tillOn }: EveningOptions): boolean {
  switch (id) {
    // Today's shelf says nothing about an earlier day.
    case "counts":
      return current;
    case "scale_sales":
      return !tillOn || day.booking !== null || actor === "owner";
    case "cash_count":
      return true;
  }
}

export function eveningOf(day: ClosingDay, options: EveningOptions): Evening {
  const { entries = [], drafts = {}, actor, tillOn, now } = options;
  const steps = options.steps.filter((id) => isOffered(id, day, options)).map((id): StepState => {
    const own = entries.filter((e) => e.event.kind === id && concerns(e, day.day));
    const { status, figure } = PROGRESS[id](day, now && { now, tillOn });
    // Money of the scale beside tickets of the same day: only the owner can say that they are other sales.
    const mixed = id === "scale_sales" && day.booking === null && (tillOn || day.tickets.count > 0);
    return {
      id,
      status: drafts[id] ? "partial" : status,
      figure,
      needed: !mixed,
      trouble: own.some((e) => e.state === "refused") ? "refused" : own.some((e) => e.state === "question") ? "question" : null,
      unsent: own.some((e) => e.state === "held" || e.state === "pending"),
      owners: mixed && actor === "staff",
    };
  });
  return { steps, missing: steps.filter((s) => s.needed && s.status !== "done").map((s) => s.id), finishedAt: day.finished_at };
}

/** "Hecho", "Sin enviar", "A medias", "Sin hacer", or what a person has to look at first. */
export function stepWord(step: StepState): string {
  if (step.trouble === "refused") return "No se pudo guardar";
  if (step.trouble === "question") return "Falta una respuesta";
  if (step.owners) return "Lo apunta el encargado";
  if (step.status === "partial") return "A medias";
  if (step.status === "done") return step.unsent ? "Sin enviar" : "Hecho";
  return step.needed ? "Sin hacer" : "";
}

/** Merma is no step: it has entries, or none. */
export function wasteWord(day: Pick<ClosingDay, "waste">): string {
  const notes = day.waste.filter((w) => w.voided_at === null).length;
  return notes === 0 ? "nada" : formatCount(notes, { one: "apunte", other: "apuntes" });
}

/** A step after the last sale: once those are done, the last customer has gone. */
export const hasLastStep = ({ steps }: Evening): boolean => steps.some((s) => s.needed && AFTER_LAST_SALE.includes(s.id));

/**
 * Whether the entry between `before` and `after` closes the shop: nothing is missing any more, and one of the
 * steps comes after the last sale. Where none does, only a person knows when that was ("Terminar").
 */
export function closesShop(before: Evening, after: Evening): boolean {
  return after.missing.length === 0 && hasLastStep(after) && (before.missing.length > 0 || before.finishedAt === null);
}
