import { CLOSING_STEPS, type ClosingStepId } from "@/lib/closing/types";
import type { FeatureKey } from "@/lib/features/registry";
import { packagedRow } from "../packaged/closing-row";
import { wasteRow } from "../waste/closing-row";
import { cashStep } from "./cash/step";
import type { AnyClosingStep, ClosingRow } from "./closing-step";
import { countsStep } from "./counts/step";
import { scaleSalesStep } from "./scale-sales/step";

/** Every step and row of "Cerrar tienda". Nobody edits this file to add a step: fill its own (closing-step.ts). */

const PARTS: Record<ClosingStepId, AnyClosingStep | null> = { counts: countsStep, scale_sales: scaleSalesStep, cash_count: cashStep };

/** Those that are built, in the order of the evening. */
export const STEPS: readonly AnyClosingStep[] = CLOSING_STEPS.flatMap((id) => PARTS[id] ?? []);

export const STEP_FEATURES: Record<ClosingStepId, FeatureKey> = { counts: "shelf_count", scale_sales: "scale_sales", cash_count: "cash_count" };

export const WASTE_ROW: ClosingRow | null = wasteRow;
export const PACKAGED_ROW: ClosingRow | null = packagedRow;
