import { eurSigned, notChecked, verdict } from "@/lib/closing/cash-words";
import { toCents } from "@/lib/money";
import type { EveningColumn } from "./column";

/** "Contar el dinero": whether each drawer fits, in the words of a list: "el dinero cuadra, −0,35", "faltan 7,40 €". */
export const drawerColumn: EveningColumn | null = {
  id: "drawer",
  head: "Contar el dinero",
  feature: "cash_count",
  cell: (view, shop) => {
    const cash = view.drawer?.[shop];
    // Nothing to count: the shop does not count its money, or nobody was there.
    if (!cash || (cash.status === "none" && cash.closed)) return { text: "–" };
    if (cash.status === "none") return { text: "sin contar" };
    if (cash.status === "unknown" || cash.difference === null) return { text: notChecked(cash) };
    const { text, amber } = verdict(cash.difference);
    const off = toCents(cash.difference);
    if (cash.status !== "ok") return { text: text.toLocaleLowerCase("es"), warn: amber };
    return { text: off === 0 ? "el dinero cuadra" : `el dinero cuadra, ${eurSigned(off).replace(/\s€$/, "")}` };
  },
  // A drawer counted today is something to read, even where nobody has pressed "Terminar".
  hasClosed: (view, shop) => (view.drawer?.[shop]?.status ?? "none") !== "none",
};
