import { vi } from "vitest";
import type { TransferActionResult, TransferRpcResult, TransferStore, WebhookSource } from "@/lib/bot/transfer-store";
import { normalizeShops, type Shop } from "@/lib/shops";
import type { ServiceClient } from "@/lib/supabase/server";

// ---------------------------------------------------------------------------
// Fake Supabase client: records every call and answers from per-table / per-RPC handlers.
// ---------------------------------------------------------------------------

export interface DbResult {
  data: unknown;
  error: { message: string; code?: string; details?: string } | null;
  /** Total row count, as PostgREST returns it for select(…, { count: "exact" }). */
  count?: number | null;
}

export interface QueryLog {
  table: string;
  ops: Array<{ op: string; args: unknown[] }>;
}

export function opArgs(q: QueryLog, op: string): unknown[] | undefined {
  return q.ops.find((o) => o.op === op)?.args;
}

export function hasOp(q: QueryLog, op: string): boolean {
  return q.ops.some((o) => o.op === op);
}

export interface FakeSupabase {
  client: ServiceClient;
  rpcCalls: Array<{ name: string; args: Record<string, unknown> }>;
  queries: QueryLog[];
}

const CHAIN_OPS = ["select", "eq", "neq", "gte", "lte", "gt", "lt", "is", "in", "limit", "range", "order", "maybeSingle", "single", "update", "insert", "upsert"];

export function createFakeSupabase(handlers: {
  rpc?: Record<string, (args: Record<string, unknown>) => DbResult>;
  from?: Record<string, (q: QueryLog) => DbResult>;
}): FakeSupabase {
  const rpcCalls: FakeSupabase["rpcCalls"] = [];
  const queries: QueryLog[] = [];

  const thenable = (produce: () => DbResult) => ({
    then<A, B>(onFulfilled?: (v: DbResult) => A | PromiseLike<A>, onRejected?: (e: unknown) => B | PromiseLike<B>) {
      return Promise.resolve().then(produce).then(onFulfilled, onRejected);
    },
  });

  const fake = {
    rpc(name: string, args: Record<string, unknown> = {}) {
      rpcCalls.push({ name, args });
      const handler = handlers.rpc?.[name];
      return thenable(() => (handler ? handler(args) : { data: null, error: { message: `NO_HANDLER ${name}` } }));
    },
    from(table: string) {
      const log: QueryLog = { table, ops: [] };
      queries.push(log);
      const builder: Record<string, unknown> = {};
      for (const op of CHAIN_OPS) {
        builder[op] = (...args: unknown[]) => {
          log.ops.push({ op, args });
          return builder;
        };
      }
      const t = thenable(() => {
        const handler = handlers.from?.[table];
        return handler ? handler(log) : { data: null, error: { message: `NO_HANDLER ${table}` } };
      });
      builder.then = t.then;
      return builder;
    },
  };
  // The fake implements only the subset of the client these modules use.
  return { client: fake as unknown as ServiceClient, rpcCalls, queries };
}

// ---------------------------------------------------------------------------
// In-memory TransferStore
// ---------------------------------------------------------------------------

export const TRANSFER_ID = "3f2c1a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b";
export const PRODUCT_ID = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";

export function transferResult(overrides: Partial<TransferRpcResult> = {}): TransferRpcResult {
  return {
    transfer_id: TRANSFER_ID,
    status: "approved",
    from_shop_id: 3,
    to_shop_id: 1,
    product_id: PRODUCT_ID,
    product_name: "Tomate Daniela",
    crates_requested: 2,
    grams_amount: 20000,
    already_resolved: false,
    from_remaining_grams: 30000,
    to_remaining_grams: 25000,
    ...overrides,
  };
}

export interface FakeStore extends TransferStore {
  claimed: Array<{ source: WebhookSource; eventId: string }>;
  approveCalls: string[];
  rejectCalls: Array<{ id: string; reason: string | null }>;
  prefixCalls: string[];
}

export function createFakeStore(opts: {
  claim?: boolean | "throw";
  approve?: TransferActionResult;
  reject?: TransferActionResult;
  pendingIds?: string[];
  shops?: Shop[];
}): FakeStore {
  const store: FakeStore = {
    claimed: [],
    approveCalls: [],
    rejectCalls: [],
    prefixCalls: [],
    async claimWebhookEvent(source, eventId) {
      if (opts.claim === "throw") throw new Error("db down");
      store.claimed.push({ source, eventId });
      return opts.claim ?? true;
    },
    async approve(id) {
      store.approveCalls.push(id);
      return opts.approve ?? { ok: true, data: transferResult() };
    },
    async reject(id, reason) {
      store.rejectCalls.push({ id, reason });
      return opts.reject ?? { ok: true, data: transferResult({ status: "rejected" }) };
    },
    async findPendingIdsByPrefix(code) {
      store.prefixCalls.push(code);
      return (opts.pendingIds ?? []).filter((id) => id.startsWith(code));
    },
    async shopNames() {
      return opts.shops ?? normalizeShops([]);
    },
  };
  return store;
}

// ---------------------------------------------------------------------------
// Mocked fetch for the Telegram Bot API / Twilio REST API
// ---------------------------------------------------------------------------

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** fetch mock that records calls and answers with `respond(call, index)`. */
export function createFetchMock(respond: (call: FetchCall, index: number) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    const call: FetchCall = { url: String(input), method: init?.method ?? "GET", headers, body: typeof init?.body === "string" ? init.body : "" };
    calls.push(call);
    return respond(call, calls.length - 1);
  });
  return { fetchImpl: fn as unknown as typeof fetch, calls };
}

/** Telegram mock answering every method successfully (message ids increase from 500). */
export function telegramOk() {
  let nextId = 500;
  return createFetchMock((call) => {
    const method = call.url.split("/").pop() ?? "";
    if (method === "sendMessage") {
      const body = JSON.parse(call.body) as { chat_id: string | number };
      return jsonResponse({ ok: true, result: { message_id: nextId++, chat: { id: Number(body.chat_id) }, text: "x" } });
    }
    if (method === "answerCallbackQuery") return jsonResponse({ ok: true, result: true });
    return jsonResponse({ ok: true, result: { message_id: 1, chat: { id: 42 } } });
  });
}

export function methodOf(call: FetchCall): string {
  return call.url.split("/").pop() ?? "";
}

export function jsonBody(call: FetchCall): Record<string, unknown> {
  return JSON.parse(call.body) as Record<string, unknown>;
}

export function formBody(call: FetchCall): URLSearchParams {
  return new URLSearchParams(call.body);
}
