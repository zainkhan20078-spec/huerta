import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { z } from "zod";
import type { ClosingDay, ClosingInfo, ClosingStepId } from "@/lib/closing/types";
import type { FeatureKey } from "@/lib/features/registry";
import type { AnyEntry, Entry } from "@/lib/offline/outbox";

/**
 * How a step plugs into "Cerrar tienda". Its owner fills one file, <step>/step.tsx; the words are in
 * lib/closing/words.ts, how far it is in lib/closing/status.ts. The shell does the rest: header, drafts, storing,
 * questions and refusals of the server, the way out to a customer and back, and closing the shop.
 */

/** What can be open: a step, or a row that is none. */
export type ClosingPart = ClosingStepId | "waste" | "packaged";

export interface StepContext {
  /** The evening with this tablet's own entries already in it. */
  day: ClosingDay;
  /** Lists and earlier totals, as last received. */
  info: ClosingInfo;
  actor: "staff" | "owner";
  /** false: an earlier day is being finished. */
  current: boolean;
}

/** An entry of the day being closed; the shell adds the day. */
export type StepEntry = Omit<AnyEntry, "day">;

export interface PartProps extends StepContext {
  /**
   * Stores an entry on the tablet and resolves; it never waits for the network. If the tablet cannot store it,
   * the frame says so and offers "Probar otra vez": the promise waits, and the form stays as it is. While
   * `correcting`, an entry of that kind takes the refused one's place. The last thing missing closes the shop.
   */
  submit(entry: StepEntry): Promise<Entry>;
  /** To another step; its onDone comes back here. */
  openStep(id: ClosingPart): void;
  /** Back to the list, or to the step that opened this one. */
  onDone(): void;
  /** A short line that goes by itself. */
  say?(line: string): void;
}

export interface ClosingStepProps<D> extends PartProps {
  /** What was typed so far; null = nothing. It is there again after a customer, a reload and a restart. */
  draft: D | null;
  /** At every key. null forgets it: after submit(). */
  saveDraft(draft: D | null): void;
  /** A refused or doubted entry to put right: fill the form with it. */
  correcting: Entry | null;
}

export interface ClosingStep<D> {
  id: ClosingStepId;
  /** Made once, outside the component. A draft it cannot read is thrown away. */
  draftSchema: z.ZodType<D>;
  /** What the draft still lacks, after "Contar el dinero: "; null = nothing worth telling. With words the step is "A medias". */
  unsaved(draft: D): string | null;
  /**
   * What of a draft is complete enough to be stored when the step is left, or at "Terminar". Never half a number.
   * If it gives anything, the draft is forgotten once that is stored; an empty list keeps the draft.
   */
  flush?(draft: D, when: "leaving" | "finishing", context: StepContext): StepEntry[];
  /** On top while an earlier day is finished. */
  pastNote?: string;
  /** Public demo: "Poner un ejemplo". */
  demoDraft?(context: StepContext): D;
  Screen: ComponentType<ClosingStepProps<D>>;
}

/** The list holds steps with different drafts: each draft meets only the step whose schema has read it. */
export type AnyClosingStep = ClosingStep<unknown>;
export const closingStep = <D>(step: ClosingStep<D>): AnyClosingStep => step as unknown as AnyClosingStep;

/** A row of the list that is no step: never missing, never in "Terminar". */
export interface ClosingRow {
  id: "waste" | "packaged";
  feature: FeatureKey;
  title: string;
  what: string;
  /** "2 apuntes", "nada" */
  figure(day: ClosingDay): string;
  Screen: ComponentType<PartProps>;
}

/** "Dinero": a key on the till that opens a dialog during the day; on phones a row of the list. */
export interface TillDialog {
  feature: FeatureKey;
  label: string;
  what: string;
  Icon: LucideIcon;
  /** `day`: the evening being finished, if it is not today's. */
  Dialog: ComponentType<{ day?: string; onClose: () => void; say: (line: string) => void }>;
}

/** "Precios nuevos": a screen of a tablet that does not sell, under the till's own header. */
export interface TillScreen {
  feature: FeatureKey;
  label: string;
  Icon: LucideIcon;
  Screen: ComponentType<{ say: (line: string) => void }>;
  /** How much waits there, on the key. A hook: called at every render of the header; 0 = no badge. */
  useCount?: () => number;
}
