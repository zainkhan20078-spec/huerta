import { PgrstError, parseError } from "./errors";
import {
  classifyParamKey,
  parseFieldRef,
  parseInList,
  parseLogicTree,
  parseNonNegativeInt,
  parseOperation,
  parseOrder,
  type Condition,
  type FieldRef,
  type Filter,
  type OrderTerm,
  type SelectItem,
} from "./parse";
import type { ForeignKey, Relation, SchemaCache } from "./schema";

/**
 * SQL generation for PostgREST-style reads (also used for the RETURNING representation of
 * mutations and for RPC result sets). Identifiers are validated against the schema cache and
 * double-quoted; every value travels as a bind parameter ($n).
 */

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function relationSql(relation: Relation): string {
  return `public.${quoteIdent(relation.name)}`;
}

export class SqlParams {
  readonly values: (string | null)[] = [];

  add(value: string | null): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

export interface Join {
  /** "one": object or null (many-to-one / one-to-one). "many": array (one-to-many). */
  cardinality: "one" | "many";
  /** Columns of the embedded relation… */
  childColumns: string[];
  /** …equal to these columns of the parent relation. */
  parentColumns: string[];
}

export type SelectEntry =
  | { kind: "star" }
  | { kind: "field"; name: string; field: FieldRef; cast: string | null }
  | { kind: "embed"; node: EmbedNode };

export type NodeCondition = Condition | { kind: "embed-exists"; key: string; exists: boolean };

export interface QueryNode {
  relation: Relation;
  alias: string;
  select: SelectEntry[];
  embeds: EmbedNode[];
  conditions: NodeCondition[];
  order: OrderTerm[];
  limit: number | null;
  offset: number | null;
}

export interface EmbedNode extends QueryNode {
  /** Output key / filter path segment: alias when given, else the embedded name. */
  key: string;
  name: string;
  join: Join;
  inner: boolean;
  /** `rel()` / `rel!inner()` select nothing: the key is omitted from the output. */
  selected: boolean;
}

export class AliasGen {
  private n = 0;

  next(): string {
    return `t${this.n++}`;
  }
}

function columnError(relation: Relation, column: string): PgrstError {
  return new PgrstError(400, "42703", `column ${relation.name}.${column} does not exist`);
}

export function requireColumn(relation: Relation, column: string): void {
  if (!relation.columnMap.has(column)) throw columnError(relation, column);
}

function sameColumns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((c) => b.includes(c));
}

interface Candidate {
  target: Relation;
  fk: ForeignKey;
  join: Join;
}

function resolveRelationship(schema: SchemaCache, parent: Relation, item: Extract<SelectItem, { kind: "embed" }>): Candidate {
  const candidates: Candidate[] = [];
  const target = schema.relations.get(item.name);
  if (target) {
    for (const fk of schema.foreignKeys) {
      if (fk.table === parent.name && fk.refTable === target.name) {
        candidates.push({ target, fk, join: { cardinality: "one", childColumns: fk.refColumns, parentColumns: fk.columns } });
      }
      if (fk.table === target.name && fk.refTable === parent.name) {
        const oneToOne = target.uniqueKeys.some((k) => sameColumns(k, fk.columns));
        candidates.push({ target, fk, join: { cardinality: oneToOne ? "one" : "many", childColumns: fk.columns, parentColumns: fk.refColumns } });
      }
    }
  } else {
    // Embedding through a foreign-key column or constraint name: `from_shop_id(name)`.
    for (const fk of schema.foreignKeys) {
      if (fk.table !== parent.name) continue;
      if ((fk.columns.length === 1 && fk.columns[0] === item.name) || fk.name === item.name) {
        const ref = schema.relations.get(fk.refTable);
        if (ref) candidates.push({ target: ref, fk, join: { cardinality: "one", childColumns: fk.refColumns, parentColumns: fk.columns } });
      }
    }
  }

  const hinted = item.hint === null ? candidates : candidates.filter((c) => c.fk.name === item.hint || (item.hint !== null && c.fk.columns.includes(item.hint)));
  if (hinted.length === 1) return hinted[0];
  if (hinted.length === 0) {
    throw new PgrstError(
      400,
      "PGRST200",
      `Could not find a relationship between '${parent.name}' and '${item.name}' in the schema cache`,
      `Searched for a foreign key relationship between '${parent.name}' and '${item.name}'${item.hint ? ` using the hint '${item.hint}'` : ""} in the schema 'public', but no matches were found.`,
      null,
    );
  }
  throw new PgrstError(
    300,
    "PGRST201",
    `Could not embed because more than one relationship was found for '${parent.name}' and '${item.name}'`,
    hinted.map((c) => ({
      cardinality: c.join.cardinality === "many" ? "one-to-many" : "many-to-one",
      embedding: `${parent.name} with ${c.target.name}`,
      relationship: `${c.fk.name} using ${c.fk.table}(${c.fk.columns.join(", ")}) and ${c.fk.refTable}(${c.fk.refColumns.join(", ")})`,
    })),
    `Try changing '${item.name}' to one of the following: ${hinted.map((c) => `'${item.name}!${c.fk.name}'`).join(", ")}. Find the desired relationship in the 'details' key.`,
  );
}

function outputName(field: FieldRef): string {
  return field.json.length > 0 ? field.json[field.json.length - 1].key : field.column;
}

/** Builds the node tree for `items` over `relation`, resolving and validating every embed and column. */
export function buildNode(schema: SchemaCache, relation: Relation, items: readonly SelectItem[], aliases: AliasGen, alias = aliases.next()): QueryNode {
  const node: QueryNode = { relation, alias, select: [], embeds: [], conditions: [], order: [], limit: null, offset: null };
  for (const item of items) {
    if (item.kind === "star") {
      node.select.push({ kind: "star" });
    } else if (item.kind === "field") {
      requireColumn(relation, item.field.column);
      node.select.push({ kind: "field", name: item.alias ?? outputName(item.field), field: item.field, cast: item.cast });
    } else {
      const { target, join } = resolveRelationship(schema, relation, item);
      const child = buildNode(schema, target, item.items, aliases);
      const embed: EmbedNode = {
        ...child,
        key: item.alias ?? item.name,
        name: item.name,
        join,
        inner: item.inner,
        selected: item.items.length > 0,
      };
      node.embeds.push(embed);
      node.select.push({ kind: "embed", node: embed });
    }
  }
  return node;
}

function findEmbed(node: QueryNode, segment: string): EmbedNode | undefined {
  return node.embeds.find((e) => e.key === segment) ?? node.embeds.find((e) => e.name === segment);
}

function nodeAtPath(root: QueryNode, path: readonly string[], key: string): QueryNode {
  let node: QueryNode = root;
  for (const segment of path) {
    const next = findEmbed(node, segment);
    if (!next) {
      throw new PgrstError(
        400,
        "PGRST108",
        `'${segment}' is not an embedded resource in this request`,
        null,
        `Verify that '${segment}' is included in the 'select' query parameter (parameter: ${key}).`,
      );
    }
    node = next;
  }
  return node;
}

/** Query parameters that are not filters at the top level. */
export const RESERVED_TOP_LEVEL = new Set(["select", "columns", "on_conflict"]);

/**
 * Distributes filters / logic trees / order / limit / offset to the root or embedded nodes.
 * `skip` lists top-level keys consumed elsewhere (e.g. RPC arguments on GET);
 * `embeddedOnly` ignores root-level parameters (mutation representations).
 */
export function applyQueryParams(
  root: QueryNode,
  params: URLSearchParams,
  skip: ReadonlySet<string> = new Set(),
  options: { embeddedOnly?: boolean } = {},
): void {
  for (const [key, value] of params) {
    if (RESERVED_TOP_LEVEL.has(key) || skip.has(key)) continue;
    const target = classifyParamKey(key);
    if (options.embeddedOnly && target.path.length === 0) continue;
    const node = nodeAtPath(root, target.path, key);
    switch (target.kind) {
      case "order":
        node.order = parseOrder(value);
        for (const term of node.order) validateOrderTerm(node, term);
        break;
      case "limit":
        node.limit = parseNonNegativeInt(value, "limit");
        break;
      case "offset":
        node.offset = parseNonNegativeInt(value, "offset");
        break;
      case "logic": {
        const tree = parseLogicTree(target.op, target.negate, value);
        validateCondition(node.relation, tree);
        node.conditions.push(tree);
        break;
      }
      case "filter": {
        const field = parseFieldRef(target.field);
        const embed = field.json.length === 0 && !node.relation.columnMap.has(field.column) ? findEmbed(node, field.column) : undefined;
        const filter = parseOperation(field, value, false);
        if (embed) {
          if (filter.op !== "is" || filter.value.toLowerCase() !== "null" || filter.quantifier !== null) {
            throw parseError(`only "is.null" and "not.is.null" filters are allowed on the embedded resource '${embed.key}'`);
          }
          node.conditions.push({ kind: "embed-exists", key: embed.key, exists: filter.negate });
        } else {
          requireColumn(node.relation, field.column);
          node.conditions.push({ kind: "filter", filter });
        }
        break;
      }
    }
  }
}

function validateCondition(relation: Relation, condition: Condition): void {
  if (condition.kind === "logic") condition.children.forEach((c) => validateCondition(relation, c));
  else requireColumn(relation, condition.filter.field.column);
}

function validateOrderTerm(node: QueryNode, term: OrderTerm): void {
  if (term.embed === null) {
    requireColumn(node.relation, term.field.column);
    return;
  }
  const embed = findEmbed(node, term.embed);
  if (!embed || embed.join.cardinality !== "one") {
    throw parseError(`cannot order by '${term.embed}': it must be an embedded to-one resource of this request`);
  }
  requireColumn(embed.relation, term.field.column);
}

// ---------------------------------------------------------------------------
// SQL rendering
// ---------------------------------------------------------------------------

export function fieldSql(alias: string, field: FieldRef, params: SqlParams): string {
  let sql = `${alias}.${quoteIdent(field.column)}`;
  for (const step of field.json) {
    sql += /^-?\d{1,9}$/.test(step.key) ? `${step.arrow}${step.key}` : `${step.arrow}${params.add(step.key)}::text`;
  }
  return sql;
}

const COMPARISON: Record<string, string> = {
  eq: "=",
  neq: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  like: "like",
  ilike: "ilike",
  match: "~",
  imatch: "~*",
  cs: "@>",
  cd: "<@",
  ov: "&&",
  sl: "<<",
  sr: ">>",
  nxr: "&<",
  nxl: "&>",
  adj: "-|-",
};

const TSQUERY_FN: Record<string, string> = {
  fts: "to_tsquery",
  plfts: "plainto_tsquery",
  phfts: "phraseto_tsquery",
  wfts: "websearch_to_tsquery",
};

function filterSql(alias: string, filter: Filter, params: SqlParams): string {
  const col = fieldSql(alias, filter.field, params);
  const { op, value } = filter;
  let expr: string;
  switch (op) {
    case "is": {
      const v = value.toLowerCase();
      if (v === "null") expr = `${col} is null`;
      else if (v === "not_null") expr = `${col} is not null`;
      else if (v === "true" || v === "false" || v === "unknown") expr = `${col} is ${v}`;
      else throw parseError(`failed to parse filter (is.${value})`, 'expected one of "null", "not_null", "true", "false", "unknown"');
      break;
    }
    case "isdistinct":
      expr = `${col} is distinct from ${params.add(value)}`;
      break;
    case "in": {
      const list = parseInList(value);
      expr = list.length === 0 ? "false" : `${col} in (${list.map((v) => params.add(v)).join(", ")})`;
      break;
    }
    case "fts":
    case "plfts":
    case "phfts":
    case "wfts":
      expr = `${col} @@ ${TSQUERY_FN[op]}(${filter.config ? `${params.add(filter.config)}::regconfig, ` : ""}${params.add(value)})`;
      break;
    default: {
      const sym = COMPARISON[op];
      const v = op === "like" || op === "ilike" ? value.replace(/\*/g, "%") : value;
      expr = filter.quantifier ? `${col} ${sym} ${filter.quantifier}(${params.add(v)})` : `${col} ${sym} ${params.add(v)}`;
    }
  }
  return filter.negate ? `not (${expr})` : expr;
}

function joinSql(child: EmbedNode, parentAlias: string): string {
  return child.join.childColumns
    .map((c, i) => `${child.alias}.${quoteIdent(c)} = ${parentAlias}.${quoteIdent(child.join.parentColumns[i])}`)
    .join(" and ");
}

function existsSql(child: EmbedNode, parentAlias: string, params: SqlParams): string {
  const where = [joinSql(child, parentAlias), ...whereParts(child, params)];
  return `exists (select 1 from ${relationSql(child.relation)} ${child.alias} where ${where.join(" and ")})`;
}

function conditionSql(node: QueryNode, condition: NodeCondition, params: SqlParams): string {
  switch (condition.kind) {
    case "filter":
      return filterSql(node.alias, condition.filter, params);
    case "logic": {
      const parts = condition.children.map((c) => conditionSql(node, c, params));
      const joined = `(${parts.join(condition.op === "and" ? " and " : " or ")})`;
      return condition.negate ? `not ${joined}` : joined;
    }
    case "embed-exists": {
      const embed = findEmbed(node, condition.key);
      if (!embed) throw parseError(`unknown embedded resource '${condition.key}'`);
      const sql = existsSql(embed, node.alias, params);
      return condition.exists ? sql : `not ${sql}`;
    }
  }
}

/** WHERE conjuncts of a node: its filters plus EXISTS(…) for every `!inner` embed. */
export function whereParts(node: QueryNode, params: SqlParams): string[] {
  const parts = node.conditions.map((c) => conditionSql(node, c, params));
  for (const child of node.embeds) {
    if (child.inner) parts.push(existsSql(child, node.alias, params));
  }
  return parts;
}

export function whereSql(node: QueryNode, params: SqlParams): string {
  const parts = whereParts(node, params);
  return parts.length > 0 ? ` where ${parts.join(" and ")}` : "";
}

export function orderSql(node: QueryNode, params: SqlParams): string {
  if (node.order.length === 0) return "";
  const terms = node.order.map((term) => {
    let expr: string;
    if (term.embed === null) {
      expr = fieldSql(node.alias, term.field, params);
    } else {
      const embed = findEmbed(node, term.embed);
      if (!embed) throw parseError(`unknown embedded resource '${term.embed}'`);
      expr = `(select ${fieldSql(embed.alias, term.field, params)} from ${relationSql(embed.relation)} ${embed.alias} where ${joinSql(embed, node.alias)} limit 1)`;
    }
    return `${expr} ${term.dir ?? "asc"}${term.nulls ? ` nulls ${term.nulls}` : ""}`;
  });
  return ` order by ${terms.join(", ")}`;
}

export function limitOffsetSql(limit: number | null, offset: number | null): string {
  return `${limit !== null ? ` limit ${limit}` : ""}${offset !== null && offset > 0 ? ` offset ${offset}` : ""}`;
}

function embedSql(child: EmbedNode, parentAlias: string, params: SqlParams): string {
  const where = [joinSql(child, parentAlias), ...whereParts(child, params)].join(" and ");
  const base = `select ${selectListSql(child, params)} from ${relationSql(child.relation)} ${child.alias} where ${where}`;
  const rowAlias = `_${child.alias}`;
  if (child.join.cardinality === "one") {
    return `(select row_to_json(${rowAlias}) from (${base} limit 1) ${rowAlias})`;
  }
  const sql = `${base}${orderSql(child, params)}${limitOffsetSql(child.limit, child.offset)}`;
  return `coalesce((select json_agg(${rowAlias}) from (${sql}) ${rowAlias}), '[]'::json)`;
}

/** Column list for a node (may be empty: `select from …` is valid in Postgres). */
export function selectListSql(node: QueryNode, params: SqlParams): string {
  const parts: string[] = [];
  for (const entry of node.select) {
    if (entry.kind === "star") {
      for (const c of node.relation.columns) parts.push(`${node.alias}.${quoteIdent(c.name)} as ${quoteIdent(c.name)}`);
    } else if (entry.kind === "field") {
      const expr = fieldSql(node.alias, entry.field, params);
      parts.push(`${entry.cast ? `(${expr})::${entry.cast}` : expr} as ${quoteIdent(entry.name)}`);
    } else if (entry.node.selected) {
      parts.push(`${embedSql(entry.node, node.alias, params)} as ${quoteIdent(entry.node.key)}`);
    }
  }
  return parts.join(", ");
}

/**
 * `select body (json array text), first (json text of row 1), n (row count)` over `fromSql`
 * (which must expose the root alias), using Postgres' own JSON serialization
 * (numeric/bigint → JSON number, timestamptz → ISO string), exactly like PostgREST.
 */
export function jsonArraySql(root: QueryNode, fromSql: string, params: SqlParams, options: { stripNulls: boolean }): string {
  const inner = `select ${selectListSql(root, params)} from ${fromSql}${whereSql(root, params)}${orderSql(root, params)}${limitOffsetSql(root.limit, root.offset)}`;
  const row = options.stripNulls ? "json_strip_nulls(row_to_json(_r))" : "row_to_json(_r)";
  return `select coalesce(json_agg(${row}), '[]'::json)::text as body, (json_agg(${row}) -> 0)::text as first, count(*)::int as n from (${inner}) _r`;
}
