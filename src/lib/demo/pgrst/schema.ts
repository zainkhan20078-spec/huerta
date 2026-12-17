import { z } from "zod";
import type { DemoDb } from "../db";

/**
 * PostgREST-style schema cache for the `public` schema, read from pg_catalog once per
 * database instance. Every identifier used in generated SQL must come from here
 * (allow-list), so request input can never inject SQL through names.
 */

export interface Column {
  name: string;
  /** format_type() output, e.g. "numeric(10,2)", "public.product_category", "text[]". */
  type: string;
  notNull: boolean;
  hasDefault: boolean;
  generated: boolean;
}

export interface Relation {
  name: string;
  kind: "table" | "view" | "function-result";
  columns: Column[];
  columnMap: ReadonlyMap<string, Column>;
  /** Primary key columns (empty for views / no PK). */
  primaryKey: string[];
  /** Plain (non-expression, non-partial) unique keys, including the primary key. */
  uniqueKeys: string[][];
}

export interface ForeignKey {
  name: string;
  table: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
}

export interface FunctionArg {
  name: string;
  type: string;
  hasDefault: boolean;
}

export type FunctionReturn =
  | { kind: "void" }
  | { kind: "scalar"; type: string }
  /** Composite rows: a table/view row type (relation set) or OUT/TABLE columns (relation null). */
  | { kind: "composite"; relation: string | null; columns: Column[] };

export interface FunctionDef {
  name: string;
  args: FunctionArg[];
  /** true when some input argument has no name (cannot be called with named arguments). */
  hasUnnamedArgs: boolean;
  returnsSet: boolean;
  returns: FunctionReturn;
}

export interface SchemaCache {
  relations: ReadonlyMap<string, Relation>;
  foreignKeys: readonly ForeignKey[];
  functions: ReadonlyMap<string, readonly FunctionDef[]>;
}

const KIND_BY_RELKIND: Record<string, Relation["kind"]> = { r: "table", p: "table", f: "table", v: "view", m: "view" };

const ColumnRowSchema = z.object({
  rel: z.string(),
  kind: z.string(),
  name: z.string(),
  type: z.string(),
  not_null: z.boolean(),
  has_default: z.boolean(),
  generated: z.boolean(),
});

const UniqueRowSchema = z.object({
  rel: z.string(),
  is_primary: z.boolean(),
  plain: z.boolean(),
  cols: z.array(z.string()).nullable(),
});

const ForeignKeyRowSchema = z.object({
  name: z.string(),
  table: z.string(),
  ref_table: z.string(),
  cols: z.array(z.string()),
  ref_cols: z.array(z.string()),
});

const FunctionRowSchema = z.object({
  name: z.string(),
  returns_set: z.boolean(),
  return_type: z.string(),
  return_relation: z.string().nullable(),
  composite_columns: z.array(z.object({ name: z.string(), type: z.string() })).nullable(),
  arg_types: z.array(z.string()),
  arg_names: z.array(z.string()).nullable(),
  arg_modes: z.array(z.string()).nullable(),
  nargdefaults: z.number().int(),
});

const COLUMNS_SQL = `
select c.relname as rel, c.relkind::text as kind, a.attname as name,
       pg_catalog.format_type(a.atttypid, a.atttypmod) as type,
       a.attnotnull as not_null,
       (a.atthasdef or a.attidentity::text <> '') as has_default,
       (a.attgenerated::text <> '') as generated
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
 where n.nspname = 'public' and c.relkind in ('r', 'p', 'f', 'v', 'm')
 order by c.relname, a.attnum`;

const UNIQUE_SQL = `
select c.relname as rel, i.indisprimary as is_primary,
       (i.indexprs is null and i.indpred is null) as plain,
       (select json_agg(a.attname order by k.ord)
          from unnest(i.indkey::int2[]) with ordinality as k(attnum, ord)
          join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum) as cols
  from pg_catalog.pg_index i
  join pg_catalog.pg_class c on c.oid = i.indrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and i.indisunique`;

const FOREIGN_KEYS_SQL = `
select con.conname as name, c.relname as "table", fc.relname as ref_table,
       (select json_agg(a.attname order by k.ord)
          from unnest(con.conkey) with ordinality as k(attnum, ord)
          join pg_catalog.pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) as cols,
       (select json_agg(a.attname order by k.ord)
          from unnest(con.confkey) with ordinality as k(attnum, ord)
          join pg_catalog.pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum) as ref_cols
  from pg_catalog.pg_constraint con
  join pg_catalog.pg_class c on c.oid = con.conrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_class fc on fc.oid = con.confrelid
  join pg_catalog.pg_namespace fn on fn.oid = fc.relnamespace
 where con.contype = 'f' and n.nspname = 'public' and fn.nspname = 'public'
 order by con.conname`;

const FUNCTIONS_SQL = `
select p.proname as name, p.proretset as returns_set,
       pg_catalog.format_type(p.prorettype, null) as return_type,
       case when t.typtype = 'c' then (
         select rc.relname from pg_catalog.pg_class rc
           join pg_catalog.pg_namespace rn on rn.oid = rc.relnamespace
          where rc.oid = t.typrelid and rn.nspname = 'public' and rc.relkind in ('r', 'p', 'f', 'v', 'm')
       ) end as return_relation,
       case when t.typtype = 'c' then (
         select json_agg(json_build_object('name', a.attname, 'type', pg_catalog.format_type(a.atttypid, a.atttypmod)) order by a.attnum)
           from pg_catalog.pg_attribute a
          where a.attrelid = t.typrelid and a.attnum > 0 and not a.attisdropped
       ) end as composite_columns,
       (select coalesce(json_agg(pg_catalog.format_type(u.t, null) order by u.ord), '[]'::json)
          from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality as u(t, ord)) as arg_types,
       to_json(p.proargnames) as arg_names,
       to_json(p.proargmodes::text[]) as arg_modes,
       p.pronargdefaults::int as nargdefaults
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  join pg_catalog.pg_type t on t.oid = p.prorettype
 where n.nspname = 'public' and p.prokind = 'f'
 order by p.proname`;

function toFunctionDef(row: z.infer<typeof FunctionRowSchema>): FunctionDef {
  const modes = row.arg_modes ?? row.arg_types.map(() => "i");
  const names = row.arg_names ?? [];
  const inputs: { name: string; type: string }[] = [];
  const outputs: Column[] = [];
  row.arg_types.forEach((type, i) => {
    const mode = modes[i] ?? "i";
    const name = names[i] ?? "";
    if (mode === "i" || mode === "b" || mode === "v") inputs.push({ name, type });
    if (mode === "o" || mode === "b" || mode === "t") outputs.push({ name, type, notNull: false, hasDefault: false, generated: false });
  });
  const firstDefault = inputs.length - row.nargdefaults;
  const args = inputs.map((a, i) => ({ name: a.name, type: a.type, hasDefault: i >= firstDefault }));

  let returns: FunctionReturn;
  if (row.return_type === "void") {
    returns = { kind: "void" };
  } else if (row.composite_columns) {
    returns = {
      kind: "composite",
      relation: row.return_relation,
      columns: row.composite_columns.map((c) => ({ name: c.name, type: c.type, notNull: false, hasDefault: false, generated: false })),
    };
  } else if (outputs.length > 0) {
    returns = { kind: "composite", relation: null, columns: outputs };
  } else {
    returns = { kind: "scalar", type: row.return_type };
  }
  return { name: row.name, args, hasUnnamedArgs: args.some((a) => a.name === ""), returnsSet: row.returns_set, returns };
}

export function makeRelation(name: string, kind: Relation["kind"], columns: Column[], primaryKey: string[] = [], uniqueKeys: string[][] = []): Relation {
  return { name, kind, columns, columnMap: new Map(columns.map((c) => [c.name, c])), primaryKey, uniqueKeys };
}

export async function loadSchemaCache(db: DemoDb): Promise<SchemaCache> {
  const [columnRows, uniqueRows, fkRows, fnRows] = [
    z.array(ColumnRowSchema).parse(await db.query(COLUMNS_SQL)),
    z.array(UniqueRowSchema).parse(await db.query(UNIQUE_SQL)),
    z.array(ForeignKeyRowSchema).parse(await db.query(FOREIGN_KEYS_SQL)),
    z.array(FunctionRowSchema).parse(await db.query(FUNCTIONS_SQL)),
  ];

  const columnsByRel = new Map<string, { kind: Relation["kind"]; columns: Column[] }>();
  for (const r of columnRows) {
    const entry = columnsByRel.get(r.rel) ?? { kind: KIND_BY_RELKIND[r.kind] ?? "table", columns: [] };
    entry.columns.push({ name: r.name, type: r.type, notNull: r.not_null, hasDefault: r.has_default, generated: r.generated });
    columnsByRel.set(r.rel, entry);
  }

  const relations = new Map<string, Relation>();
  for (const [name, entry] of columnsByRel) {
    const uniques = uniqueRows.filter((u) => u.rel === name && u.plain && u.cols && u.cols.length > 0);
    const pk = uniques.find((u) => u.is_primary)?.cols ?? [];
    relations.set(
      name,
      makeRelation(
        name,
        entry.kind,
        entry.columns,
        pk,
        uniques.map((u) => u.cols ?? []),
      ),
    );
  }

  const functions = new Map<string, FunctionDef[]>();
  for (const row of fnRows) {
    const def = toFunctionDef(row);
    functions.set(def.name, [...(functions.get(def.name) ?? []), def]);
  }

  const foreignKeys: ForeignKey[] = fkRows.map((f) => ({
    name: f.name,
    table: f.table,
    columns: f.cols,
    refTable: f.ref_table,
    refColumns: f.ref_cols,
  }));

  return { relations, foreignKeys, functions };
}

const caches = new WeakMap<DemoDb, Promise<SchemaCache>>();

/** Cached per database instance (like PostgREST's schema cache; restart to reload). */
export function getSchemaCache(db: DemoDb): Promise<SchemaCache> {
  let cached = caches.get(db);
  if (!cached) {
    cached = loadSchemaCache(db);
    caches.set(db, cached);
    cached.catch(() => caches.delete(db));
  }
  return cached;
}

/** Forces the next request to re-read pg_catalog (NOTIFY pgrst, 'reload schema' equivalent). */
export function invalidateSchemaCache(db: DemoDb): void {
  caches.delete(db);
}
