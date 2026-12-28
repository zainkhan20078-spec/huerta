/**
 * Shops in a sentence or a column head. Shops that are only numbered ("Tienda 1") are named by
 * their number once the word has been said ("Las tiendas 1 y 2 … La 3"); shops with a name of
 * their own are always named ("Delicias y Actur").
 */

const NUMBERED = /^Tienda (\d+)$/;
const list = new Intl.ListFormat("es-ES", { type: "conjunction" });

function numbersOf(names: readonly string[]): string[] | null {
  const numbers = names.flatMap((name) => NUMBERED.exec(name)?.[1] ?? []);
  return numbers.length === names.length ? numbers : null;
}

/** Head of a column that adds shops up: "Las 3", or which ones: "1 y 2", "Delicias y Actur". */
export function totalOf(names: readonly string[], all: number): string {
  if (names.length === all && all > 1) return `Las ${all}`;
  return list.format(numbersOf(names) ?? names);
}

/** The same in a narrow column, where names do not fit: "Las 3", "1 y 2", "2 de 3". */
export function shortTotalOf(names: readonly string[], all: number): string {
  return names.length === all || numbersOf(names) !== null ? totalOf(names, all) : `${names.length} de ${all}`;
}

/** The subject of a sentence: "La Tienda 1", "Las tiendas 1 y 2", "Delicias y Actur". */
export function theShops(names: readonly string[]): string {
  const numbers = numbersOf(names);
  if (numbers === null) return list.format(names);
  return numbers.length === 1 ? `La Tienda ${numbers[0]}` : `Las tiendas ${list.format(numbers)}`;
}

/** The same once "tienda" has been said: "La 3", "La 1 y la 3". */
export function theOthers(names: readonly string[]): string {
  const numbers = numbersOf(names);
  if (numbers === null) return list.format(names);
  return `La ${list.format(numbers.map((n, i) => (i === 0 ? n : `la ${n}`)))}`;
}

/** After "en" or "de": "la Tienda 2", "las tiendas 1 y 2", "Delicias". */
export function shopsObject(names: readonly string[]): string {
  const text = theShops(names);
  return numbersOf(names) === null ? text : text.charAt(0).toLowerCase() + text.slice(1);
}

/** After "en", where only numbers are needed: "la 2", "la 1 y la 3", "Delicias". */
export function shortShops(names: readonly string[]): string {
  const text = theOthers(names);
  return numbersOf(names) === null ? text : text.charAt(0).toLowerCase() + text.slice(1);
}
