import { log } from "../log";
import type { DemoRole } from "./config";
import type { DemoDb, Transaction } from "./db";
import { PgrstError, parseError, toPgrstError } from "./pgrst/errors";
import { parseColumnList, parseSelect } from "./pgrst/parse";
import { getSchemaCache, makeRelation, type FunctionDef, type Relation, type SchemaCache } from "./pgrst/schema";
import {
  AliasGen,
  applyQueryParams,
  buildNode,
  jsonArraySql,
  quoteIdent,
  relationSql,
  requireColumn,
  SqlParams,
  whereSql,
  type QueryNode,
} from "./pgrst/sql";

/**
 * PostgREST v12 emulation over the demo PGlite database — enough of the protocol for
 * @supabase/postgrest-js: reads with embeds/filters/order/range/count, insert/upsert/update/
 * delete with Prefer handling, RPC (named args, defaults, scalar/jsonb/void/setof returns),
 * `Accept: application/vnd.pgrst.object+json` (406 PGRST116) and PostgREST error bodies.
 *
 * Every request runs in its own transaction as the database owner (RLS is not enforced).
 */

export interface RestRequest {
  method: string;
  /** Path segments after `rest/v1`. */
  segments: readonly string[];
  url: URL;
  headers: Headers;
  readBody: () => Promise<string>;
  role: DemoRole;
}

interface Preferences {
  return: "minimal" | "representation" | "headers-only" | null;
  count: "exact" | "planned" | "estimated" | null;
  resolution: "merge-duplicates" | "ignore-duplicates" | null;
  missing: "default" | "null" | null;
  tx: "commit" | "rollback" | null;
  handling: "strict" | "lenient" | null;
  maxAffected: number | null;
}

interface AcceptInfo {
  single: boolean;
  stripNulls: boolean;
}

interface QueryResultRow {
  body: string | null;
  first: string | null;
  n: number;
}

function oneOf<T extends string>(value: string, allowed: readonly T[]): T | null {
  return (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** PostgREST reads the first occurrence of each preference. */
export function parsePrefer(header: string | null): Preferences {
  const prefs: Preferences = { return: null, count: null, resolution: null, missing: null, tx: null, handling: null, maxAffected: null };
  const seen = new Set<string>();
  for (const raw of (header ?? "").split(",")) {
    const token = raw.trim();
    if (token === "") continue;
    const eq = token.indexOf("=");
    const key = (eq < 0 ? token : token.slice(0, eq)).trim().toLowerCase();
    const value = eq < 0 ? "" : token.slice(eq + 1).trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    switch (key) {
      case "return":
        prefs.return = oneOf(value, ["minimal", "representation", "headers-only"] as const);
        break;
      case "count":
        prefs.count = oneOf(value, ["exact", "planned", "estimated"] as const);
        break;
      case "resolution":
        prefs.resolution = oneOf(value, ["merge-duplicates", "ignore-duplicates"] as const);
        break;
      case "missing":
        prefs.missing = oneOf(value, ["default", "null"] as const);
        break;
      case "tx":
        prefs.tx = oneOf(value, ["commit", "rollback"] as const);
        break;
      case "handling":
        prefs.handling = oneOf(value, ["strict", "lenient"] as const);
        break;
      case "max-affected":
        prefs.maxAffected = /^\d{1,9}$/.test(value) ? Number(value) : null;
        break;
    }
  }
  return prefs;
}

export function parseAccept(header: string | null): AcceptInfo {
  if (!header || header.trim() === "") return { single: false, stripNulls: false };
  for (const part of header.split(",")) {
    const [typeRaw, ...paramParts] = part.split(";");
    const type = typeRaw.trim().toLowerCase();
    const stripNulls = paramParts.some((p) => p.trim().toLowerCase() === "nulls=stripped");
    if (type === "application/vnd.pgrst.object+json" || type === "application/vnd.pgrst.object") return { single: true, stripNulls };
    if (type === "application/json" || type === "application/vnd.pgrst.array+json" || type === "*/*" || type === "application/*") {
      return { single: false, stripNulls };
    }
  }
  throw new PgrstError(406, "PGRST107", `None of these media types are available: ${header}`);
}

function jsonResponse(status: number, body: string | null, extraHeaders: Record<string, string> = {}): Response {
  const headers = new Headers(extraHeaders);
  if (body !== null) headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(status === 204 ? null : body, { status, headers });
}

export function errorResponse(err: unknown): Response {
  const e = toPgrstError(err);
  if (e.status >= 500) log.error("demo.postgrest_failed", { code: e.code }, err);
  return jsonResponse(e.status, JSON.stringify(e.body()));
}

function singularError(rows: number): PgrstError {
  return new PgrstError(
    406,
    "PGRST116",
    "JSON object requested, multiple (or no) rows returned",
    `Results contain ${rows} rows, application/vnd.pgrst.object+json requires 1 row`,
  );
}

function contentRange(offset: number, rows: number, total: number | null): string {
  const totalPart = total === null ? "*" : String(total);
  return rows > 0 ? `${offset}-${offset + rows - 1}/${totalPart}` : `*/${totalPart}`;
}

function parseJsonBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new PgrstError(400, "PGRST102", "Empty or invalid json");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireObject(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new PgrstError(400, "PGRST102", "Empty or invalid json", "Expected a JSON object");
  return value;
}

function hasKey(row: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(row, key);
}

function requirePayloadColumn(relation: Relation, column: string): void {
  if (!relation.columnMap.has(column)) {
    throw new PgrstError(400, "PGRST204", `Could not find the '${column}' column of '${relation.name}' in the schema cache`);
  }
}

function readOnlyError(): PgrstError {
  return new PgrstError(401, "42501", "permission denied: the demo anon key is read-only (use the service role key on the server)");
}

async function setRequestClaims(tx: Transaction, role: DemoRole): Promise<void> {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role })]);
}

function applyRangeHeader(root: QueryNode, headers: Headers): void {
  if (root.limit !== null || root.offset !== null) return;
  const m = /^\s*(?:items=)?(\d{1,9})-(\d{0,9})\s*$/.exec(headers.get("range") ?? "");
  if (!m) return;
  const from = Number(m[1]);
  const to = m[2] === "" ? null : Number(m[2]);
  if (to !== null && to < from) throw new PgrstError(416, "PGRST103", "Requested range not satisfiable");
  root.offset = from;
  root.limit = to === null ? null : to - from + 1;
}

/** Runs `sql` (+ optional count query) in a request transaction; handles single/strict/rollback rules. */
async function runInTransaction(
  db: DemoDb,
  role: DemoRole,
  main: { sql: string; params: SqlParams },
  count: { sql: string; params: SqlParams } | null,
  check: (row: QueryResultRow) => PgrstError | null,
  rollback: boolean,
): Promise<{ row: QueryResultRow; total: number | null }> {
  const outcome = await db.transaction(async (tx) => {
    await setRequestClaims(tx, role);
    const row = (await tx.query<QueryResultRow>(main.sql, main.params.values)).rows[0] ?? { body: null, first: null, n: 0 };
    const total = count ? ((await tx.query<{ total: number }>(count.sql, count.params.values)).rows[0]?.total ?? 0) : null;
    const error = check(row);
    if (error || rollback) await tx.rollback();
    return { row, total, error };
  });
  if (outcome.error) throw outcome.error;
  return { row: outcome.row, total: outcome.total };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function handleRead(db: DemoDb, schema: SchemaCache, relation: Relation, req: RestRequest, head: boolean): Promise<Response> {
  const accept = parseAccept(req.headers.get("accept"));
  const prefs = parsePrefer(req.headers.get("prefer"));
  const root = buildNode(schema, relation, parseSelect(req.url.searchParams.get("select") ?? "*"), new AliasGen());
  applyQueryParams(root, req.url.searchParams);
  applyRangeHeader(root, req.headers);

  const params = new SqlParams();
  const sql = jsonArraySql(root, `${relationSql(relation)} ${root.alias}`, params, accept);
  let count: { sql: string; params: SqlParams } | null = null;
  if (prefs.count) {
    const countParams = new SqlParams();
    count = { sql: `select count(*)::int as total from ${relationSql(relation)} ${root.alias}${whereSql(root, countParams)}`, params: countParams };
  }

  const { row, total } = await runInTransaction(db, req.role, { sql, params }, count, (r) => (accept.single && r.n !== 1 ? singularError(r.n) : null), false);
  const offset = root.offset ?? 0;
  const headers = { "Content-Range": contentRange(offset, row.n, total) };
  // PostgREST's rangeStatus: 416 past the end, 206 when only part of a counted result is returned.
  if (total !== null && offset > total) {
    throw new PgrstError(416, "PGRST103", "Requested range not satisfiable", `An offset of ${offset} was requested, but there are only ${total} rows.`);
  }
  const status = total !== null && row.n < total ? 206 : 200;
  if (head) return jsonResponse(status, null, headers);
  return jsonResponse(status, accept.single ? (row.first ?? "null") : (row.body ?? "[]"), headers);
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

/** Representation of the rows returned by the DML CTE (`select` + embedded params only). */
function representationNode(schema: SchemaCache, relation: Relation, req: RestRequest): QueryNode {
  const node = buildNode(schema, relation, parseSelect(req.url.searchParams.get("select") ?? "*"), new AliasGen());
  applyQueryParams(node, req.url.searchParams, new Set(), { embeddedOnly: true });
  return node;
}

async function runMutation(
  db: DemoDb,
  schema: SchemaCache,
  relation: Relation,
  req: RestRequest,
  dml: string,
  params: SqlParams,
  successStatus: 200 | 201,
): Promise<Response> {
  const prefs = parsePrefer(req.headers.get("prefer"));
  const representation = prefs.return === "representation";
  const accept = representation ? parseAccept(req.headers.get("accept")) : { single: false, stripNulls: false };

  let sql: string;
  if (representation) {
    const node = representationNode(schema, relation, req);
    sql = `with pgrst_mut as (${dml}) ${jsonArraySql(node, `pgrst_mut ${node.alias}`, params, accept)}`;
  } else {
    sql = `with pgrst_mut as (${dml}) select null::text as body, null::text as first, count(*)::int as n from pgrst_mut`;
  }

  const { row } = await runInTransaction(
    db,
    req.role,
    { sql, params },
    null,
    (r) => {
      if (prefs.handling === "strict" && prefs.maxAffected !== null && r.n > prefs.maxAffected) {
        return new PgrstError(400, "PGRST124", "Query result exceeds max-affected preference constraint", `The query affects ${r.n} rows`);
      }
      return representation && accept.single && r.n !== 1 ? singularError(r.n) : null;
    },
    prefs.tx === "rollback",
  );

  const headers: Record<string, string> = { "Content-Range": `*/${prefs.count ? row.n : "*"}` };
  if (!representation) return jsonResponse(successStatus === 201 ? 201 : 204, null, headers);
  return jsonResponse(successStatus, accept.single ? (row.first ?? "null") : (row.body ?? "[]"), headers);
}

async function handleInsert(db: DemoDb, schema: SchemaCache, relation: Relation, req: RestRequest): Promise<Response> {
  const prefs = parsePrefer(req.headers.get("prefer"));
  const payload = parseJsonBody(await req.readBody());
  const rows = Array.isArray(payload) ? payload.map(requireObject) : [requireObject(payload)];

  const columnsParam = req.url.searchParams.get("columns");
  let columns: string[];
  if (columnsParam !== null) {
    columns = parseColumnList(columnsParam);
  } else {
    columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    const signature = [...columns].sort().join(",");
    if (rows.some((r) => Object.keys(r).sort().join(",") !== signature)) {
      throw new PgrstError(400, "PGRST102", "All object keys must match");
    }
  }
  columns.forEach((c) => requirePayloadColumn(relation, c));

  const params = new SqlParams();
  const rel = relationSql(relation);
  let dml: string;
  if (rows.length === 0) {
    dml = `select * from ${rel} where false`;
  } else if (columns.length === 0) {
    if (rows.length > 1) throw parseError("inserting several empty objects is not supported by the demo backend");
    dml = `insert into ${rel} default values`;
  } else {
    const values = rows.map((row) => {
      const p = params.add(JSON.stringify(row));
      const cells = columns.map((c) => {
        if (hasKey(row, c)) return `(json_populate_record(null::${rel}, ${p}::json)).${quoteIdent(c)}`;
        return prefs.missing === "default" ? "default" : "null";
      });
      return `(${cells.join(", ")})`;
    });
    dml = `insert into ${rel} (${columns.map(quoteIdent).join(", ")}) values ${values.join(", ")}`;

    if (prefs.resolution) {
      const onConflictParam = req.url.searchParams.get("on_conflict");
      const target = onConflictParam !== null ? parseColumnList(onConflictParam) : relation.primaryKey;
      if (target.length === 0) throw parseError(`on_conflict is required: '${relation.name}' has no primary key`);
      target.forEach((c) => requireColumn(relation, c));
      const conflict = `(${target.map(quoteIdent).join(", ")})`;
      dml +=
        prefs.resolution === "ignore-duplicates"
          ? ` on conflict ${conflict} do nothing`
          : ` on conflict ${conflict} do update set ${columns.map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`).join(", ")}`;
    }
  }
  if (rows.length > 0) dml += " returning *";
  return runMutation(db, schema, relation, req, dml, params, 201);
}

/** Root node carrying the request's filters (for UPDATE/DELETE WHERE). Supabase rejects unfiltered writes. */
function filteredRoot(schema: SchemaCache, relation: Relation, req: RestRequest, verb: "UPDATE" | "DELETE"): QueryNode {
  const root = buildNode(schema, relation, parseSelect(req.url.searchParams.get("select") ?? "*"), new AliasGen());
  applyQueryParams(root, req.url.searchParams);
  if (root.conditions.length === 0 && !root.embeds.some((e) => e.inner)) {
    throw new PgrstError(400, "21000", `${verb} requires a WHERE clause`);
  }
  return root;
}

async function handleUpdate(db: DemoDb, schema: SchemaCache, relation: Relation, req: RestRequest): Promise<Response> {
  const payload = requireObject(parseJsonBody(await req.readBody()));
  const columnsParam = req.url.searchParams.get("columns");
  const columns = columnsParam !== null ? parseColumnList(columnsParam) : Object.keys(payload);
  columns.forEach((c) => requirePayloadColumn(relation, c));
  const root = filteredRoot(schema, relation, req, "UPDATE");

  const params = new SqlParams();
  const rel = relationSql(relation);
  const where = whereSql(root, params);
  let dml: string;
  if (columns.length === 0) {
    dml = `select ${root.alias}.* from ${rel} ${root.alias} where false`;
  } else {
    const p = params.add(JSON.stringify(payload));
    const set = columns.map((c) => `${quoteIdent(c)} = (json_populate_record(null::${rel}, ${p}::json)).${quoteIdent(c)}`).join(", ");
    dml = `update ${rel} ${root.alias} set ${set}${where} returning ${root.alias}.*`;
  }
  return runMutation(db, schema, relation, req, dml, params, 200);
}

async function handleDelete(db: DemoDb, schema: SchemaCache, relation: Relation, req: RestRequest): Promise<Response> {
  const root = filteredRoot(schema, relation, req, "DELETE");
  const params = new SqlParams();
  const dml = `delete from ${relationSql(relation)} ${root.alias}${whereSql(root, params)} returning ${root.alias}.*`;
  return runMutation(db, schema, relation, req, dml, params, 200);
}

// ---------------------------------------------------------------------------
// RPC
// ---------------------------------------------------------------------------

function signature(fn: FunctionDef): string {
  return `public.${fn.name}(${fn.args.map((a) => `${a.name} => ${a.type}`).join(", ")})`;
}

function resolveFunction(schema: SchemaCache, name: string, keys: readonly string[]): FunctionDef {
  const candidates = schema.functions.get(name) ?? [];
  const matches = candidates.filter(
    (f) =>
      !f.hasUnnamedArgs &&
      keys.every((k) => f.args.some((a) => a.name === k)) &&
      f.args.every((a) => a.hasDefault || keys.includes(a.name)),
  );
  if (matches.length === 1) return matches[0];
  const sortedKeys = [...keys].sort().join(", ");
  if (matches.length === 0) {
    throw new PgrstError(
      404,
      "PGRST202",
      `Could not find the function public.${name}(${sortedKeys}) in the schema cache`,
      `Searched for the function public.${name} with parameters ${sortedKeys || "(none)"} or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.`,
    );
  }
  throw new PgrstError(
    300,
    "PGRST203",
    `Could not choose the best candidate function between: ${matches.map(signature).join(", ")}`,
    null,
    "Try renaming the parameters or the function itself in the database so function overloading can be resolved",
  );
}

async function handleRpc(db: DemoDb, schema: SchemaCache, req: RestRequest, name: string): Promise<Response> {
  const method = req.method.toUpperCase();
  if (method !== "POST" && method !== "GET" && method !== "HEAD") {
    throw new PgrstError(405, "PGRST117", `Unsupported HTTP method: ${method}`);
  }
  if (req.role === "anon") throw readOnlyError();

  let args: Record<string, unknown> = {};
  const consumed = new Set<string>();
  if (method === "POST") {
    const text = await req.readBody();
    args = text.trim() === "" ? {} : requireObject(parseJsonBody(text));
  } else {
    const argNames = new Set((schema.functions.get(name) ?? []).flatMap((f) => f.args.map((a) => a.name)));
    for (const [k, v] of req.url.searchParams) {
      if (argNames.has(k)) {
        args[k] = v;
        consumed.add(k);
      }
    }
  }

  const keys = Object.keys(args);
  const fn = resolveFunction(schema, name, keys);
  const prefs = parsePrefer(req.headers.get("prefer"));
  const accept = parseAccept(req.headers.get("accept"));
  const params = new SqlParams();
  const provided = fn.args.filter((a) => keys.includes(a.name));
  const call = `public.${quoteIdent(fn.name)}(${provided.map((a) => `${quoteIdent(a.name)} => _args.${quoteIdent(a.name)}`).join(", ")})`;
  const argsFrom =
    provided.length > 0
      ? `json_to_record(${params.add(JSON.stringify(args))}::json) as _args(${provided.map((a) => `${quoteIdent(a.name)} ${a.type}`).join(", ")})`
      : null;
  const lateral = (source: string) => (argsFrom ? `${argsFrom} cross join lateral ${source}` : source);
  const head = method === "HEAD";

  if (fn.returns.kind === "void") {
    // Its own statement: a void call inside a subquery could be pruned by the planner.
    await db.transaction(async (tx) => {
      await setRequestClaims(tx, req.role);
      await tx.query(`select ${call}${argsFrom ? ` from ${argsFrom}` : ""}`, params.values);
      if (prefs.tx === "rollback") await tx.rollback();
    });
    return jsonResponse(204, null);
  }

  if (fn.returns.kind === "scalar") {
    const sql = fn.returnsSet
      ? `select coalesce(json_agg(_v.v), '[]'::json)::text as body, (json_agg(_v.v) -> 0)::text as first, count(*)::int as n from ${lateral(`${call} as _v(v)`)}`
      : `select to_json(${call})::text as body, null::text as first, 1 as n${argsFrom ? ` from ${argsFrom}` : ""}`;
    const { row } = await runInTransaction(
      db,
      req.role,
      { sql, params },
      null,
      (r) => (fn.returnsSet && accept.single && r.n !== 1 ? singularError(r.n) : null),
      prefs.tx === "rollback",
    );
    if (head) return jsonResponse(200, null);
    const body = fn.returnsSet && accept.single ? row.first : row.body;
    return jsonResponse(200, body ?? "null", fn.returnsSet ? { "Content-Range": contentRange(0, row.n, prefs.count ? row.n : null) } : {});
  }

  const relation =
    (fn.returns.relation !== null ? schema.relations.get(fn.returns.relation) : undefined) ??
    makeRelation(fn.name, "function-result", fn.returns.columns);
  const root = buildNode(schema, relation, parseSelect(req.url.searchParams.get("select") ?? "*"), new AliasGen());
  applyQueryParams(root, req.url.searchParams, consumed);
  const single = accept.single || !fn.returnsSet;
  const sql = jsonArraySql(root, lateral(`${call} ${root.alias}`), params, accept);
  const { row } = await runInTransaction(
    db,
    req.role,
    { sql, params },
    null,
    (r) => (fn.returnsSet && accept.single && r.n !== 1 ? singularError(r.n) : null),
    prefs.tx === "rollback",
  );
  if (head) return jsonResponse(200, null);
  return jsonResponse(200, single ? (row.first ?? "null") : (row.body ?? "[]"), {
    "Content-Range": contentRange(root.offset ?? 0, row.n, prefs.count ? row.n : null),
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function handleRest(db: DemoDb, req: RestRequest): Promise<Response> {
  try {
    const method = req.method.toUpperCase();
    const readLike = method === "GET" || method === "HEAD";
    const profile = req.headers.get(readLike ? "accept-profile" : "content-profile");
    if (profile !== null && profile.trim() !== "" && profile.trim() !== "public") {
      throw new PgrstError(406, "PGRST106", "The schema must be one of the following: public");
    }
    const schema = await getSchemaCache(db);

    if (req.segments.length === 2 && req.segments[0] === "rpc") return await handleRpc(db, schema, req, req.segments[1]);
    if (req.segments.length !== 1 || req.segments[0] === "") {
      throw new PgrstError(404, "PGRST125", "Invalid path specified in request URL");
    }
    const name = req.segments[0];
    const relation = schema.relations.get(name);
    if (!relation) {
      throw new PgrstError(404, "PGRST205", `Could not find the table 'public.${name}' in the schema cache`);
    }
    if (req.role === "anon" && !readLike) throw readOnlyError();

    switch (method) {
      case "GET":
        return await handleRead(db, schema, relation, req, false);
      case "HEAD":
        return await handleRead(db, schema, relation, req, true);
      case "POST":
        return await handleInsert(db, schema, relation, req);
      case "PATCH":
        return await handleUpdate(db, schema, relation, req);
      case "DELETE":
        return await handleDelete(db, schema, relation, req);
      default:
        throw new PgrstError(405, "PGRST117", `Unsupported HTTP method: ${method}`);
    }
  } catch (err) {
    return errorResponse(err);
  }
}
