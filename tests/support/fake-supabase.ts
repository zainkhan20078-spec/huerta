import type { ServiceClient } from "@/lib/supabase/server";

/**
 * Minimal in-memory stand-in for the service-role Supabase client: records every
 * query / RPC / storage call and answers them through test-provided resolvers.
 * No network.
 */

export interface FakeError {
  message: string;
  code?: string;
}
export interface FakeResult {
  data: unknown;
  error: FakeError | null;
}
export interface QueryOp {
  op: string;
  args: unknown[];
}
export interface QueryCall {
  table: string;
  ops: QueryOp[];
}
export interface RpcCall {
  fn: string;
  args: unknown;
}
export interface UploadCall {
  bucket: string;
  path: string;
  body: Uint8Array;
  options: unknown;
}

export interface FakeSupabaseOptions {
  query?: (call: QueryCall) => FakeResult;
  rpc?: (call: RpcCall) => FakeResult;
  upload?: (call: UploadCall) => FakeResult;
}

class FakeQuery implements PromiseLike<FakeResult> {
  private readonly ops: QueryOp[] = [];

  constructor(
    private readonly table: string,
    private readonly resolve: (call: QueryCall) => FakeResult,
    private readonly log: QueryCall[],
  ) {}

  private record(op: string, args: unknown[]): this {
    this.ops.push({ op, args });
    return this;
  }

  select(...args: unknown[]) {
    return this.record("select", args);
  }
  update(...args: unknown[]) {
    return this.record("update", args);
  }
  eq(...args: unknown[]) {
    return this.record("eq", args);
  }
  gt(...args: unknown[]) {
    return this.record("gt", args);
  }
  is(...args: unknown[]) {
    return this.record("is", args);
  }
  gte(...args: unknown[]) {
    return this.record("gte", args);
  }
  lte(...args: unknown[]) {
    return this.record("lte", args);
  }
  or(...args: unknown[]) {
    return this.record("or", args);
  }
  maybeSingle(...args: unknown[]) {
    return this.record("maybeSingle", args);
  }
  in(...args: unknown[]) {
    return this.record("in", args);
  }
  order(...args: unknown[]) {
    return this.record("order", args);
  }
  limit(...args: unknown[]) {
    return this.record("limit", args);
  }

  then<T1 = FakeResult, T2 = never>(
    onfulfilled?: ((value: FakeResult) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    const call: QueryCall = { table: this.table, ops: this.ops };
    this.log.push(call);
    return Promise.resolve()
      .then(() => this.resolve(call))
      .then(onfulfilled, onrejected);
  }
}

export const FAKE_SUPABASE_URL = "https://fake-project.supabase.co";

export function createFakeSupabase(options: FakeSupabaseOptions = {}) {
  const queries: QueryCall[] = [];
  const rpcCalls: RpcCall[] = [];
  const uploads: UploadCall[] = [];
  const resolveQuery = options.query ?? (() => ({ data: [], error: null }));
  const resolveRpc = options.rpc ?? (() => ({ data: null, error: { message: "NOT_MOCKED" } }));
  const resolveUpload = options.upload ?? ((call: UploadCall) => ({ data: { id: "obj", path: call.path, fullPath: `${call.bucket}/${call.path}` }, error: null }));

  const fake = {
    from: (table: string) => new FakeQuery(table, resolveQuery, queries),
    rpc: async (fn: string, args: unknown) => {
      const call = { fn, args };
      rpcCalls.push(call);
      return resolveRpc(call);
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, body: Uint8Array, opts: unknown) => {
          const call = { bucket, path, body, options: opts };
          uploads.push(call);
          return resolveUpload(call);
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `${FAKE_SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}` } }),
      }),
    },
  };

  return { client: fake as unknown as ServiceClient, queries, rpcCalls, uploads };
}

export function opArgs(call: QueryCall, op: string): unknown[][] {
  return call.ops.filter((o) => o.op === op).map((o) => o.args);
}
