import { z } from "zod";
import type { Product } from "@/lib/contracts";
import { formatCount, UNIT_WORDS } from "@/lib/money";
import type { TillEventPayload } from "./events";

/** "Contar envasados": cases and loose units as they are typed, and what goes to the server. Pure. (IJ) */

const RowSchema = z.object({
  /** The count's own id, made at the first key: sent twice, it is one count. */
  id: z.string(),
  /** As typed; "" = nobody has. */
  cases: z.string(),
  loose: z.string(),
  /** The tablet's own clock, at the last key. */
  at: z.string(),
  /** "Sí, es así" was said of this figure. */
  confirmed: z.boolean().optional(),
  /** Figures taken over from the count before, not typed again yet: the pad starts them afresh. */
  kept: z.array(z.enum(["cases", "loose"])).optional(),
});
export type UnitCountRow = z.infer<typeof RowSchema>;

/** By product. */
export const UnitCountDraftSchema = z.record(z.string(), RowSchema);
export type UnitCountDraft = z.infer<typeof UnitCountDraftSchema>;

/** Where the tablet keeps what it has sent today (lib/offline/drafts.ts, with the day): for the closing's row and to show it again. */
export const COUNTED_STEP = "packaged-counted";

/** null: nobody has counted it, and it keeps its stock. */
export function unitTotal({ cases, loose }: Pick<UnitCountRow, "cases" | "loose">, perCase: number): number | null {
  if (cases === "" && loose === "") return null;
  return Number(cases || "0") * perCase + Number(loose || "0");
}

export function splitUnits(units: number, perCase: number): Pick<UnitCountRow, "cases" | "loose"> {
  if (perCase <= 1) return { cases: "", loose: String(units) };
  return { cases: String(Math.floor(units / perCase)), loose: String(units % perCase) };
}

/** The rows somebody touched, as items of one "anytime" count. */
export function unitCountItems(draft: UnitCountDraft, products: readonly Product[]): TillEventPayload<"counts">["items"] {
  return products.flatMap((p) => {
    const row = draft[p.id];
    const units = row ? unitTotal(row, p.units_per_case ?? 1) : null;
    if (!row || units === null) return [];
    return [{ id: row.id, product_id: p.id, counted_at: row.at, units, ...(row.confirmed ? { answers: { far_off: "yes" as const } } : {}) }];
  });
}

/** The person's own figure, never anything of the record. */
export function unitQuestionText(name: string, units: number): string {
  return `${name}: ${units === 0 ? "nada" : formatCount(units, UNIT_WORDS)}.`;
}
