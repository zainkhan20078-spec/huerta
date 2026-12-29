/** What the owner reads beside an entry that looked odd or came late. Staff never receive these facts. Pure. */

export interface MarkFacts {
  /** The figure looked odd. */
  doubtful?: boolean;
  /** Somebody in the shop confirmed it. */
  asked?: boolean;
  /** More than 7 days on its way. */
  late?: boolean;
}

export interface MarkWords {
  text: "Sin confirmar" | "Confirmado en la tienda";
  /** Somebody has to look at it. */
  warn: boolean;
}

export function markOf({ doubtful = false, asked = false, late = false }: MarkFacts): MarkWords | null {
  if (late || (doubtful && !asked)) return { text: "Sin confirmar", warn: true };
  return doubtful ? { text: "Confirmado en la tienda", warn: false } : null;
}
