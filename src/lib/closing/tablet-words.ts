import { formatTimeMadrid } from "@/lib/time";
import { closingDayAt, shortDay } from "./closing-day";
import type { CashResult } from "./types";

type Said = Pick<Exclude<CashResult, { status: "none" }>, "owner_said" | "shop_said" | "others_used" | "others_at">;

/** In Cierre: whose answer about the other tablet it is, and what the shop has said since (decision 93). Client-safe. */
export function whoSaid({ owner_said, shop_said, others_used, others_at }: Said, day: string): string[] {
  const when = (at: string) => {
    const on = closingDayAt(new Date(at));
    return `${on === day ? "" : `el ${shortDay(on)}, `}${formatTimeMadrid(at)}`;
  };
  const yes = (used: boolean) => (used ? "sí" : "no");
  if (owner_said) {
    return [`Tu respuesta: ${owner_said.used ? "sí, se ha usado después" : "no se ha usado después"}, ${when(owner_said.at)}.`, ...(shop_said ? [`La tienda dijo después que ${yes(shop_said.used)}, ${when(shop_said.at)}.`] : [])];
  }
  return others_used != null && others_at != null ? [`La tienda dijo que ${yes(others_used)}, ${when(others_at)}.`] : [];
}
