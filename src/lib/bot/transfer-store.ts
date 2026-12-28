import "server-only";
import { z } from "zod";
import { TransferResolutionSchema, type TransferResolution } from "@/lib/admin/rpc-results";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import type { Shop } from "@/lib/shops";
import { readRows } from "@/lib/supabase/read";
import { callRpc, TransferShortfallSchema, type TransferShortfall } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { loadShopsOrLabels } from "@/lib/supabase/shops";
import { DbId } from "@/lib/supabase/values";
import { uuidPrefixBounds } from "./commands";

/**
 * Data port used by the bot webhooks. The Supabase adapter below goes through callRpc /
 * readRows; handlers depend only on the TransferStore interface so they can be
 * unit-tested with an in-memory fake.
 */

export type WebhookSource = "telegram" | "twilio";

/** approve_stock_transfer / reject_stock_transfer jsonb result (the dashboard parses the same). */
export type TransferRpcResult = TransferResolution;

/** Codes the bot reports. RPC_ERROR covers every other failure (database down, unknown code, unexpected shape). */
export type TransferFailureCode = "TRANSFER_NOT_FOUND" | "TRANSFER_ALREADY_REJECTED" | "TRANSFER_ALREADY_APPROVED" | "TRANSFER_EXCEEDS_STOCK" | "RPC_ERROR";

export type TransferFailure =
  | { ok: false; code: Exclude<TransferFailureCode, "TRANSFER_EXCEEDS_STOCK"> }
  /** The giving shop holds less than asked (null: the database did not say how much). */
  | { ok: false; code: "TRANSFER_EXCEEDS_STOCK"; shortfall: TransferShortfall | null };

export type TransferActionResult = { ok: true; data: TransferRpcResult } | TransferFailure;

export interface TransferStore {
  /** true the first time (source, eventId) is seen. Throws on DB failure. */
  claimWebhookEvent(source: WebhookSource, eventId: string): Promise<boolean>;
  approve(transferId: string): Promise<TransferActionResult>;
  reject(transferId: string, reason: string | null): Promise<TransferActionResult>;
  /** Ids of PENDING transfers whose id starts with `code` (at most `limit`). Throws on DB failure. */
  findPendingIdsByPrefix(code: string, limit?: number): Promise<string[]>;
  /** The 3 shops with their display names (read them with shopName). Never throws: logs and falls back to the "Shop n" labels. */
  shopNames(): Promise<Shop[]>;
}

const KNOWN_FAILURES = ["TRANSFER_NOT_FOUND", "TRANSFER_ALREADY_REJECTED", "TRANSFER_ALREADY_APPROVED"] as const;
type KnownFailure = (typeof KNOWN_FAILURES)[number];

function knownFailure(err: unknown): KnownFailure | null {
  if (!(err instanceof AppError)) return null;
  return KNOWN_FAILURES.find((code) => code === err.code) ?? null;
}

async function resolveTransfer(run: () => Promise<TransferRpcResult>, fn: string): Promise<TransferActionResult> {
  try {
    return { ok: true, data: await run() };
  } catch (err) {
    if (err instanceof AppError && err.code === "TRANSFER_EXCEEDS_STOCK") {
      return { ok: false, code: err.code, shortfall: TransferShortfallSchema.safeParse(err.details).data ?? null };
    }
    const code = knownFailure(err);
    if (code) return { ok: false, code };
    log.error("bot.transfer_rpc_failed", { rpc: fn }, err);
    return { ok: false, code: "RPC_ERROR" };
  }
}

const ClaimArgsSchema = z.object({ p_source: z.enum(["telegram", "twilio"]), p_event_id: z.string().trim().min(1).max(128) });
const ReasonSchema = z.string().trim().max(500).nullable();
const IdRowsSchema = z.array(z.object({ id: DbId }));

export function createTransferStore(client: ServiceClient): TransferStore {
  return {
    async claimWebhookEvent(source, eventId) {
      const args = ClaimArgsSchema.parse({ p_source: source, p_event_id: eventId });
      return callRpc(client, "claim_webhook_event", args, z.boolean());
    },

    async approve(transferId) {
      const transfer_id = DbId.parse(transferId);
      return resolveTransfer(() => callRpc(client, "approve_stock_transfer", { transfer_id }, TransferResolutionSchema), "approve_stock_transfer");
    },

    async reject(transferId, reason) {
      const transfer_id = DbId.parse(transferId);
      const p_reason = ReasonSchema.parse(reason);
      const args = p_reason === null ? { transfer_id } : { transfer_id, p_reason };
      return resolveTransfer(() => callRpc(client, "reject_stock_transfer", args, TransferResolutionSchema), "reject_stock_transfer");
    },

    async findPendingIdsByPrefix(code, limit = 5) {
      const bounds = uuidPrefixBounds(code);
      if (!bounds) return [];
      const query = client.from("stock_transfers").select("id").eq("status", "pending").gte("id", bounds.lo).lte("id", bounds.hi).limit(limit);
      return readRows("stock_transfers.prefix", IdRowsSchema, await query).map((r) => r.id);
    },

    async shopNames() {
      return loadShopsOrLabels(client, "bot");
    },
  };
}
