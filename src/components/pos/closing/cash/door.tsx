import { Banknote } from "lucide-react";
import type { TillDialog } from "../closing-step";
import { MoneyDialog } from "./MoneyDialog";

/** Money taken out of the drawer or put in during the day. */
export const cashDoor: TillDialog | null = { feature: "cash_count", label: "Dinero", what: "Sacado o metido hoy", Icon: Banknote, Dialog: MoneyDialog };
