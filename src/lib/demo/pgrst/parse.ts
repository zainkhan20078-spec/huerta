import { parseError } from "./errors";

/**
 * PostgREST v12 query-string grammar: `select`, horizontal filters, logic trees
 * (`or=(…)`, `and=(…)`), `order`, `limit`/`offset`. Produces plain data; the SQL
 * builder validates every identifier against the schema cache.
 */

export interface JsonStep {
  arrow: "->" | "->>";
  key: string;
}

export interface FieldRef {
  column: string;
  json: JsonStep[];
}

export type SelectItem =
  | { kind: "star" }
  | { kind: "field"; alias: string | null; field: FieldRef; cast: string | null }
  | { kind: "embed"; alias: string | null; name: string; hint: string | null; inner: boolean; items: SelectItem[] };

export const FILTER_OPS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "like",
  "ilike",
  "match",
  "imatch",
  "is",
  "isdistinct",
  "in",
  "cs",
  "cd",
  "ov",
  "sl",
  "sr",
  "nxr",
  "nxl",
  "adj",
  "fts",
  "plfts",
  "phfts",
  "wfts",
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

const QUANTIFIABLE_OPS: ReadonlySet<string> = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "match", "imatch"]);
const FTS_OPS: ReadonlySet<string> = new Set(["fts", "plfts", "phfts", "wfts"]);

export interface Filter {
  field: FieldRef;
  negate: boolean;
  op: FilterOp;
  quantifier: "any" | "all" | null;
  config: string | null;
  value: string;
}

export type Condition = { kind: "filter"; filter: Filter } | { kind: "logic"; op: "and" | "or"; negate: boolean; children: Condition[] };

export interface OrderTerm {
  /** Embedded (to-one) resource the column belongs to: `order=rel(col).desc`. */
  embed: string | null;
  field: FieldRef;
  dir: "asc" | "desc" | null;
  nulls: "first" | "last" | null;
}

/** Allowed `::cast` targets in select (a fixed allow-list: casts are spliced into SQL). */
const CASTS: ReadonlySet<string> = new Set([
  "text",
  "varchar",
  "char",
  "int",
  "int2",
  "int4",
  "int8",
  "integer",
  "smallint",
  "bigint",
  "numeric",
  "decimal",
  "real",
  "float4",
  "float8",
  "boolean",
  "bool",
  "date",
  "time",
  "timetz",
  "timestamp",
  "timestamptz",
  "interval",
  "json",
  "jsonb",
  "uuid",
]);

const IDENT_CHAR = /[\p{L}\p{N}_$]/u;

class Reader {
  pos = 0;

  constructor(
    readonly src: string,
    private readonly what: string,
  ) {}

  get done(): boolean {
    return this.pos >= this.src.length;
  }

  peek(offset = 0): string {
    return this.src[this.pos + offset] ?? "";
  }

  startsWith(s: string): boolean {
    return this.src.startsWith(s, this.pos);
  }

  fail(reason: string): never {
    throw parseError(`failed to parse ${this.what} (${this.src})`, `${reason} at position ${this.pos}`);
  }

  expect(ch: string): void {
    if (this.peek() !== ch) this.fail(`expected "${ch}"`);
    this.pos++;
  }

  ident(): string {
    if (this.peek() === '"') {
      this.pos++;
      let out = "";
      while (!this.done && this.peek() !== '"') {
        if (this.peek() === "\\") this.pos++;
        out += this.peek();
        this.pos++;
      }
      this.expect('"');
      if (out === "") this.fail("empty identifier");
      return out;
    }
    const start = this.pos;
    if (this.peek() === "-" && /\d/.test(this.peek(1))) this.pos++;
    while (!this.done && IDENT_CHAR.test(this.peek())) this.pos++;
    if (this.pos === start) this.fail("expected an identifier");
    return this.src.slice(start, this.pos);
  }

  jsonSteps(): JsonStep[] {
    const steps: JsonStep[] = [];
    while (this.startsWith("->")) {
      const arrow = this.startsWith("->>") ? "->>" : "->";
      this.pos += arrow.length;
      steps.push({ arrow, key: this.ident() });
    }
    return steps;
  }
}

// ---------------------------------------------------------------------------
// select
// ---------------------------------------------------------------------------

export function parseSelect(src: string): SelectItem[] {
  if (src.trim() === "") return [{ kind: "star" }];
  const r = new Reader(src, "select parameter");
  const items = parseItems(r, false);
  if (!r.done) r.fail("unexpected character");
  return items;
}

function parseItems(r: Reader, nested: boolean): SelectItem[] {
  const items: SelectItem[] = [];
  if (nested && r.peek() === ")") return items;
  for (;;) {
    items.push(parseItem(r));
    if (r.peek() !== ",") break;
    r.pos++;
  }
  return items;
}

function parseItem(r: Reader): SelectItem {
  if (r.peek() === "*") {
    r.pos++;
    return { kind: "star" };
  }
  if (r.startsWith("...")) {
    throw parseError("spread embedding (...relation) is not supported by the demo backend");
  }
  let alias: string | null = null;
  let name = r.ident();
  if (r.peek() === ":" && r.peek(1) !== ":") {
    r.pos++;
    alias = name;
    name = r.ident();
  }

  if (r.peek() === "!" || r.peek() === "(") {
    let hint: string | null = null;
    let inner = false;
    while (r.peek() === "!") {
      r.pos++;
      const h = r.ident();
      if (h === "inner") inner = true;
      else if (h === "left") inner = false;
      else if (hint === null) hint = h;
      else r.fail("only one relationship hint is supported");
    }
    r.expect("(");
    const items = parseItems(r, true);
    r.expect(")");
    return { kind: "embed", alias, name, hint, inner, items };
  }

  const json = r.jsonSteps();
  let cast: string | null = null;
  if (r.startsWith("::")) {
    r.pos += 2;
    cast = r.ident().toLowerCase();
    if (!CASTS.has(cast)) r.fail(`unsupported cast "${cast}"`);
  }
  if (r.peek() === ".") {
    throw parseError("aggregate functions in select are not supported by the demo backend");
  }
  return { kind: "field", alias, field: { column: name, json }, cast };
}

// ---------------------------------------------------------------------------
// filters & logic trees
// ---------------------------------------------------------------------------

export function parseFieldRef(src: string): FieldRef {
  const r = new Reader(src, "column");
  const column = r.ident();
  const json = r.jsonSteps();
  if (!r.done) r.fail("unexpected character");
  return { column, json };
}

function isFilterOp(op: string): op is FilterOp {
  return (FILTER_OPS as readonly string[]).includes(op);
}

/** Strips one level of double quotes (`"a,b"` → `a,b`), honouring backslash escapes. */
export function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return value;
}

/** Splits on `sep` outside quotes, parentheses and braces. */
export function splitTopLevel(src: string, sep = ","): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      current += ch;
      if (ch === "\\" && i + 1 < src.length) {
        current += src[++i];
      } else if (ch === '"') {
        quoted = false;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === "(" || ch === "{") depth++;
    else if (ch === ")" || ch === "}") depth--;
    if (depth < 0) throw parseError(`unbalanced parentheses in (${src})`);
    if (ch === sep && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (quoted || depth !== 0) throw parseError(`unbalanced quotes or parentheses in (${src})`);
  parts.push(current);
  return parts.map((p) => p.trim());
}

/** `in.(a,"b,c",d)` list → ["a", "b,c", "d"]. */
export function parseInList(value: string): string[] {
  if (!value.startsWith("(") || !value.endsWith(")")) throw parseError(`failed to parse in list (${value})`, 'expected "(" … ")"');
  const inner = value.slice(1, -1);
  if (inner.trim() === "") return [];
  return splitTopLevel(inner, ",").map(unquote);
}

/** `[not.]op[(any|all)|(config)].value` for an already-parsed field. */
export function parseOperation(field: FieldRef, raw: string, unquoteValue: boolean): Filter {
  let rest = raw;
  let negate = false;
  if (rest.startsWith("not.")) {
    negate = true;
    rest = rest.slice(4);
  }
  const m = /^([a-z]+)(?:\(([a-z_]+)\))?\.([\s\S]*)$/.exec(rest);
  if (!m || !isFilterOp(m[1])) throw parseError(`failed to parse filter (${raw})`, "unknown or missing operator");
  const op = m[1];
  const modifier = m[2] ?? null;
  let quantifier: Filter["quantifier"] = null;
  let config: string | null = null;
  if (modifier !== null) {
    if ((modifier === "any" || modifier === "all") && QUANTIFIABLE_OPS.has(op)) quantifier = modifier;
    else if (FTS_OPS.has(op)) config = modifier;
    else throw parseError(`failed to parse filter (${raw})`, `modifier "${modifier}" not allowed for operator ${op}`);
  }
  const value = unquoteValue ? unquote(m[3]) : m[3];
  return { field, negate, op, quantifier, config, value };
}

export function parseLogicTree(op: "and" | "or", negate: boolean, raw: string): Condition {
  if (!raw.startsWith("(") || !raw.endsWith(")")) throw parseError(`failed to parse logic tree (${raw})`, 'expected "(" … ")"');
  const inner = raw.slice(1, -1);
  if (inner.trim() === "") throw parseError(`failed to parse logic tree (${raw})`, "empty logic tree");
  return { kind: "logic", op, negate, children: splitTopLevel(inner, ",").map(parseLogicItem) };
}

function parseLogicItem(item: string): Condition {
  const nested = /^(not\.)?(and|or)(\([\s\S]*\))$/.exec(item);
  if (nested) return parseLogicTree(nested[2] === "and" ? "and" : "or", Boolean(nested[1]), nested[3]);
  const dot = item.indexOf(".");
  if (dot <= 0) throw parseError(`failed to parse logic tree item (${item})`);
  const field = parseFieldRef(item.slice(0, dot));
  return { kind: "filter", filter: parseOperation(field, item.slice(dot + 1), true) };
}

// ---------------------------------------------------------------------------
// order, limit, offset
// ---------------------------------------------------------------------------

export function parseOrder(raw: string): OrderTerm[] {
  if (raw.trim() === "") return [];
  return splitTopLevel(raw, ",").map((term) => {
    let embed: string | null = null;
    let fieldSrc: string;
    let modifiers: string;
    const embedded = /^([^().]+)\(([^()]+)\)(.*)$/.exec(term);
    if (embedded) {
      embed = embedded[1];
      fieldSrc = embedded[2];
      modifiers = embedded[3];
    } else {
      const dot = term.indexOf(".");
      fieldSrc = dot < 0 ? term : term.slice(0, dot);
      modifiers = dot < 0 ? "" : term.slice(dot);
    }
    let dir: OrderTerm["dir"] = null;
    let nulls: OrderTerm["nulls"] = null;
    for (const mod of modifiers.split(".").filter((s) => s !== "")) {
      if (mod === "asc" || mod === "desc") dir = mod;
      else if (mod === "nullsfirst") nulls = "first";
      else if (mod === "nullslast") nulls = "last";
      else throw parseError(`failed to parse order (${raw})`, `unknown modifier "${mod}"`);
    }
    return { embed, field: parseFieldRef(fieldSrc), dir, nulls };
  });
}

export function parseNonNegativeInt(raw: string, what: string): number {
  if (!/^\d{1,9}$/.test(raw.trim())) throw parseError(`failed to parse ${what} (${raw})`, "expected a non-negative integer");
  return Number(raw.trim());
}

/** Comma-separated column list (`columns`, `on_conflict`), optionally double-quoted. */
export function parseColumnList(raw: string): string[] {
  return splitTopLevel(raw, ",")
    .map(unquote)
    .filter((c) => c !== "");
}

// ---------------------------------------------------------------------------
// query-string keys
// ---------------------------------------------------------------------------

export type ParamTarget =
  | { kind: "filter"; path: string[]; field: string }
  | { kind: "logic"; path: string[]; op: "and" | "or"; negate: boolean }
  | { kind: "order" | "limit" | "offset"; path: string[] };

/** `products.name` → embedded filter; `products.order` → embedded order; `not.or` → negated logic tree. */
export function classifyParamKey(key: string): ParamTarget {
  const arrow = key.indexOf("->");
  const head = arrow >= 0 ? key.slice(0, arrow) : key;
  const tail = arrow >= 0 ? key.slice(arrow) : "";
  const segments = head.split(".");
  if (segments.some((s) => s === "")) throw parseError(`failed to parse query parameter (${key})`);
  const last = segments[segments.length - 1];
  if (tail === "") {
    if (last === "or" || last === "and") {
      const negate = segments.length >= 2 && segments[segments.length - 2] === "not";
      return { kind: "logic", path: segments.slice(0, negate ? -2 : -1), op: last, negate };
    }
    if (last === "order" || last === "limit" || last === "offset") return { kind: last, path: segments.slice(0, -1) };
  }
  return { kind: "filter", path: segments.slice(0, -1), field: last + tail };
}
