/** Spanish order for names, wherever a list is sorted by them: accents do not count, "Ñ" follows "N". */
const spanish = new Intl.Collator("es", { numeric: true });

export const byName = (a: string, b: string): number => spanish.compare(a, b);

/** A list for a scale: by its codes as numbers ("9" before "15"), then what has none, by name. */
export function byShelfCode(a: { code: string | null; name: string }, b: { code: string | null; name: string }): number {
  if (a.code !== null && b.code !== null) return spanish.compare(a.code, b.code) || byName(a.name, b.name);
  if (a.code !== null || b.code !== null) return a.code !== null ? -1 : 1;
  return byName(a.name, b.name);
}
