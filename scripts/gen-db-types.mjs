#!/usr/bin/env node
/**
 * Generates src/lib/supabase/database.types.ts from the SQL migrations, offline.
 *
 * Spins up an in-process Postgres (PGlite), applies the SQL of schemaScripts()
 * (scripts/lib/schema.mjs: supabase/local-stubs.sql, then every migration in name
 * order), introspects schema `public` through pg_catalog and prints the result in
 * `supabase gen types typescript` format.
 *
 *   node scripts/gen-db-types.mjs           write the file
 *   node scripts/gen-db-types.mjs --check   exit 1 if the file is out of date (CI)
 *   node scripts/gen-db-types.mjs --stdout  print instead of writing
 *
 * Conventions mirrored from supabase gen types:
 *   - Insert: a column is optional when nullable, defaulted, identity or generated;
 *     `generated always` identity and generated columns are `never`.
 *   - View columns are always nullable.
 *   - Function args with a default are optional; RETURNS TABLE columns are not
 *     nullable unless the function comment lists them after `@nullable`.
 *   - Tables, views and functions are emitted in creation (oid) order.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { schemaScripts } from "./lib/schema.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(ROOT, "src", "lib", "supabase", "database.types.ts");
const SCHEMA = "public";
const PRINT_WIDTH = 120;
const POSTGREST_VERSION = "12.2.3 (519615d)";

const HEADER = `/**
 * Database types in \`supabase gen types typescript\` format.
 *
 * Source of truth: supabase/migrations/*.sql. This file is the contract the SQL
 * must satisfy (ARCHITECTURE.md §3). Regenerate with \`npm run db:types\`
 * (scripts/gen-db-types.mjs, which introspects the migrated schema in PGlite) or,
 * against a live project, \`supabase gen types typescript --linked\`.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];
`;

const FOOTER = `
type PublicSchema = Database["public"];

export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"];
export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"];
export type Views<T extends keyof PublicSchema["Views"]> = PublicSchema["Views"][T]["Row"];
export type Enums<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T];
export type RpcArgs<T extends keyof PublicSchema["Functions"]> = PublicSchema["Functions"][T]["Args"];
export type RpcReturns<T extends keyof PublicSchema["Functions"]> = PublicSchema["Functions"][T]["Returns"];
`;

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

async function buildDatabase() {
  const db = await PGlite.create();
  for (const script of schemaScripts(ROOT)) {
    try {
      await db.exec(script.sql);
    } catch (err) {
      throw new Error(`${script.name} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return db;
}

/** Describes a type oid: (name, schema, kind, element type for arrays). */
const TYPE_INFO_SQL = `
  select t.oid::int as oid,
         t.typname as name,
         tn.nspname as schema,
         t.typtype as kind,
         t.typcategory as category,
         e.typname as elem_name,
         en.nspname as elem_schema,
         e.typtype as elem_kind
    from pg_type t
    join pg_namespace tn on tn.oid = t.typnamespace
    left join pg_type e on e.oid = t.typelem and t.typcategory = 'A'
    left join pg_namespace en on en.oid = e.typnamespace
`;

async function introspect(db) {
  const types = new Map((await db.query(TYPE_INFO_SQL)).rows.map((r) => [r.oid, r]));

  const relations = (
    await db.query(
      `select c.oid::int as oid, c.relname as name, c.relkind as kind
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = $1 and c.relkind in ('r', 'p', 'v', 'm')
        order by c.oid`,
      [SCHEMA],
    )
  ).rows;

  const columns = (
    await db.query(
      `select a.attrelid::int as rel, a.attname as name, a.attnum::int as num, a.atttypid::int as type,
              a.attnotnull as not_null, a.atthasdef as has_default,
              a.attidentity::text as identity, a.attgenerated::text as generated
         from pg_attribute a
         join pg_class c on c.oid = a.attrelid
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = $1 and c.relkind in ('r', 'p', 'v', 'm') and a.attnum > 0 and not a.attisdropped
        order by a.attrelid, a.attnum`,
      [SCHEMA],
    )
  ).rows;

  const foreignKeys = (
    await db.query(
      `select con.conname as name, con.conrelid::int as rel, fc.relname as ref_table,
              (select array_agg(a.attname order by k.ord) from unnest(con.conkey) with ordinality k(num, ord)
                 join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.num) as columns,
              (select array_agg(a.attname order by k.ord) from unnest(con.confkey) with ordinality k(num, ord)
                 join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.num) as ref_columns,
              (select min(k) from unnest(con.conkey) k)::int as first_num,
              exists (
                select 1 from pg_index i
                 where i.indrelid = con.conrelid and i.indisunique and i.indpred is null
                   and i.indnkeyatts = cardinality(con.conkey)
                   and (i.indkey::int2[])[0:i.indnkeyatts - 1] @> con.conkey
                   and (i.indkey::int2[])[0:i.indnkeyatts - 1] <@ con.conkey
              ) as one_to_one
         from pg_constraint con
         join pg_class c on c.oid = con.conrelid
         join pg_namespace n on n.oid = c.relnamespace
         join pg_class fc on fc.oid = con.confrelid
        where con.contype = 'f' and n.nspname = $1
        order by con.conrelid, first_num, con.conname`,
      [SCHEMA],
    )
  ).rows;

  const functions = (
    await db.query(
      `select p.oid::int as oid, p.proname as name, p.proretset as returns_set, p.prorettype::int as return_type,
              p.pronargs::int as nargs, p.pronargdefaults::int as nargdefaults,
              coalesce(obj_description(p.oid, 'pg_proc'), '') as comment
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = $1 and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
        order by p.oid`,
      [SCHEMA],
    )
  ).rows;

  const functionArgs = (
    await db.query(
      `select p.oid::int as fn, a.ord::int as ord, coalesce(p.proargnames[a.ord], '') as name,
              coalesce(p.proargmodes[a.ord]::text, 'i') as mode, a.type::int as type
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         cross join lateral unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality as a(type, ord)
        where n.nspname = $1 and p.prokind = 'f'
        order by p.oid, a.ord`,
      [SCHEMA],
    )
  ).rows;

  const enums = (
    await db.query(
      `select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder) as labels
         from pg_type t
         join pg_namespace n on n.oid = t.typnamespace
         join pg_enum e on e.enumtypid = t.oid
        where n.nspname = $1
        group by t.oid, t.typname
        order by t.oid`,
      [SCHEMA],
    )
  ).rows;

  return { types, relations, columns, foreignKeys, functions, functionArgs, enums };
}

// ---------------------------------------------------------------------------
// Type mapping
// ---------------------------------------------------------------------------

const NUMBER_TYPES = new Set(["int2", "int4", "int8", "float4", "float8", "numeric", "money", "oid"]);
const STRING_TYPES = new Set([
  "text", "varchar", "bpchar", "char", "name", "uuid", "date", "time", "timetz", "timestamp", "timestamptz",
  "interval", "inet", "cidr", "macaddr", "citext", "bytea", "tsvector",
]);

function scalarTs(name, schema, kind) {
  if (kind === "e") {
    if (schema !== SCHEMA) throw new Error(`Enum ${schema}.${name} is outside schema ${SCHEMA}`);
    return `Database["public"]["Enums"]["${name}"]`;
  }
  if (NUMBER_TYPES.has(name)) return "number";
  if (name === "bool") return "boolean";
  if (name === "json" || name === "jsonb") return "Json";
  if (STRING_TYPES.has(name)) return "string";
  if (name === "void") return "undefined";
  if (name === "record") return "Record<string, unknown>";
  return "unknown";
}

function tsType(types, oid) {
  const t = types.get(oid);
  if (!t) throw new Error(`Unknown type oid ${oid}`);
  if (t.category === "A" && t.elem_name) {
    const elem = scalarTs(t.elem_name, t.elem_schema, t.elem_kind);
    return elem.includes(" ") ? `(${elem})[]` : `${elem}[]`;
  }
  return scalarTs(t.name, t.schema, t.kind);
}

function nullableHints(comment) {
  const m = /@nullable\s+([\w\s,]+)/.exec(comment);
  return new Set(m ? m[1].split(/[\s,]+/).filter(Boolean) : []);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const pad = (n) => " ".repeat(n);

/** `{ a: T; b?: U }` on one line when it fits, else one field per line (prettier-like). */
function objectType(fields, indent, prefix, suffix) {
  if (fields.length === 0) return [`${pad(indent)}${prefix}Record<PropertyKey, never>${suffix}`];
  const inline = `${pad(indent)}${prefix}{ ${fields.join("; ")} }${suffix}`;
  if (inline.length <= PRINT_WIDTH) return [inline];
  return [`${pad(indent)}${prefix}{`, ...fields.map((f) => `${pad(indent + 2)}${f};`), `${pad(indent)}}${suffix}`];
}

function blockObject(fields, indent, prefix) {
  return [`${pad(indent)}${prefix}{`, ...fields.map((f) => `${pad(indent + 2)}${f};`), `${pad(indent)}};`];
}

function renderRelationships(fks, indent) {
  if (fks.length === 0) return [`${pad(indent)}Relationships: [];`];
  const out = [`${pad(indent)}Relationships: [`];
  for (const fk of fks) {
    const cols = fk.columns.map((c) => `"${c}"`).join(", ");
    const refCols = fk.ref_columns.map((c) => `"${c}"`).join(", ");
    out.push(
      `${pad(indent + 2)}{`,
      `${pad(indent + 4)}foreignKeyName: "${fk.name}";`,
      `${pad(indent + 4)}columns: [${cols}];`,
      `${pad(indent + 4)}isOneToOne: ${fk.one_to_one};`,
      `${pad(indent + 4)}referencedRelation: "${fk.ref_table}";`,
      `${pad(indent + 4)}referencedColumns: [${refCols}];`,
      `${pad(indent + 2)}},`,
    );
  }
  out.push(`${pad(indent)}];`);
  return out;
}

function renderTable(rel, cols, fks, types) {
  const row = [];
  const insert = [];
  const update = [];
  for (const c of cols) {
    const base = tsType(types, c.type);
    const type = c.not_null ? base : `${base} | null`;
    row.push(`${c.name}: ${type}`);
    const alwaysGenerated = c.identity === "a" || c.generated === "s";
    if (alwaysGenerated) {
      insert.push(`${c.name}?: never`);
      update.push(`${c.name}?: never`);
      continue;
    }
    const optional = !c.not_null || c.has_default || c.identity === "d";
    insert.push(`${c.name}${optional ? "?" : ""}: ${type}`);
    update.push(`${c.name}?: ${type}`);
  }
  return [
    `      ${rel.name}: {`,
    ...blockObject(row, 8, "Row: "),
    ...blockObject(insert, 8, "Insert: "),
    ...blockObject(update, 8, "Update: "),
    ...renderRelationships(fks, 8),
    `      };`,
  ];
}

function renderView(rel, cols, types) {
  const row = cols.map((c) => `${c.name}: ${tsType(types, c.type)} | null`);
  return [`      ${rel.name}: {`, ...blockObject(row, 8, "Row: "), `        Relationships: [];`, `      };`];
}

function renderFunction(fn, args, types) {
  const inputs = args.filter((a) => a.mode === "i" || a.mode === "b" || a.mode === "v");
  const outputs = args.filter((a) => a.mode === "t" || a.mode === "o" || a.mode === "b");
  const firstDefaulted = inputs.length - fn.nargdefaults;
  const argFields = inputs.map((a, i) => {
    if (!a.name) throw new Error(`Function ${fn.name} has an unnamed argument (PostgREST needs names)`);
    return `${a.name}${i >= firstDefaulted ? "?" : ""}: ${tsType(types, a.type)}`;
  });

  let returns;
  const tableOutputs = outputs.filter((a) => a.mode === "t" || a.mode === "o");
  if (tableOutputs.length > 0) {
    const nullable = nullableHints(fn.comment);
    const fields = tableOutputs.map((a) => `${a.name}: ${tsType(types, a.type)}${nullable.has(a.name) ? " | null" : ""}`);
    returns = { fields, array: fn.returns_set };
  } else {
    const scalar = tsType(types, fn.return_type);
    returns = { scalar: fn.returns_set ? `${scalar}[]` : scalar };
  }

  const out = [`      ${fn.name}: {`];
  out.push(...objectType(argFields, 8, "Args: ", ";"));
  if ("scalar" in returns) out.push(`        Returns: ${returns.scalar};`);
  else out.push(...objectType(returns.fields, 8, "Returns: ", returns.array ? "[];" : ";"));
  out.push(`      };`);
  return out;
}

function renderEnum(e) {
  const union = e.labels.map((l) => `"${l}"`).join(" | ");
  const inline = `      ${e.name}: ${union};`;
  if (inline.length <= PRINT_WIDTH) return [inline];
  return [`      ${e.name}:`, ...e.labels.map((l, i) => `        | "${l}"${i === e.labels.length - 1 ? ";" : ""}`)];
}

function render(schema) {
  const { types, relations, columns, foreignKeys, functions, functionArgs, enums } = schema;
  const colsByRel = groupBy(columns, (c) => c.rel);
  const fksByRel = groupBy(foreignKeys, (f) => f.rel);
  const argsByFn = groupBy(functionArgs, (a) => a.fn);
  const tables = relations.filter((r) => r.kind === "r" || r.kind === "p");
  const views = relations.filter((r) => r.kind === "v" || r.kind === "m");

  const lines = [
    "export type Database = {",
    "  __InternalSupabase: {",
    `    PostgrestVersion: "${POSTGREST_VERSION}";`,
    "  };",
    "  public: {",
    "    Tables: {",
  ];
  for (const t of tables) lines.push(...renderTable(t, colsByRel.get(t.oid) ?? [], fksByRel.get(t.oid) ?? [], types));
  lines.push("    };", "    Views: {");
  if (views.length === 0) lines.push("      [_ in never]: never;");
  for (const v of views) lines.push(...renderView(v, colsByRel.get(v.oid) ?? [], types));
  lines.push("    };", "    Functions: {");
  if (functions.length === 0) lines.push("      [_ in never]: never;");
  for (const f of functions) lines.push(...renderFunction(f, argsByFn.get(f.oid) ?? [], types));
  lines.push("    };", "    Enums: {");
  if (enums.length === 0) lines.push("      [_ in never]: never;");
  for (const e of enums) lines.push(...renderEnum(e));
  lines.push("    };", "    CompositeTypes: {", "      [_ in never]: never;", "    };", "  };", "};");

  return `${HEADER}\n${lines.join("\n")}\n${FOOTER}`;
}

function groupBy(items, key) {
  const map = new Map();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const mode = process.argv.includes("--check") ? "check" : process.argv.includes("--stdout") ? "stdout" : "write";
  const db = await buildDatabase();
  try {
    const output = render(await introspect(db));
    if (mode === "stdout") {
      process.stdout.write(output);
    } else if (mode === "check") {
      const current = readFileSync(OUTPUT, "utf8").replace(/\r\n/g, "\n");
      if (current !== output) {
        console.error(`${OUTPUT} is out of date. Run: npm run db:types`);
        process.exitCode = 1;
      } else {
        console.log("database.types.ts is up to date.");
      }
    } else {
      writeFileSync(OUTPUT, output);
      console.log(`Wrote ${OUTPUT}`);
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
