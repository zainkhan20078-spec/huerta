import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { isSessionError, requestJson, type FetchLike, type RequestError } from "@/lib/client/request";
import type { ClosingInfo } from "@/lib/closing/types";
import { ProductSchema, StockTransferSchema, type ShopId } from "@/lib/contracts";
import type { FeatureOverride } from "@/lib/features/resolve";
import { keepWithheld } from "@/lib/features/till";
import { log, zodSummary } from "@/lib/log";
import type { Database } from "@/lib/supabase/database.types";
import { applyCatalogChange, applyLedgerToCatalog, catalogFromSnapshot, type CatalogChange, type CatalogState } from "./catalog";
import { DeletedRowSchema, LedgerEventSchema, type LedgerEvent } from "./schemas";
import { TillPollResponseSchema, type TillPoll } from "./till-poll";

/**
 * Live products / inventory / transfers for the POS (spec §S4.2, ARCHITECTURE.md §5).
 *
 * Realtime postgres_changes keep the state fresh between reconciliations; a full
 * snapshot from GET /api/pos/inventory replaces it every 30 s (every 8 s while
 * realtime is unavailable or the channel is not SUBSCRIBED), on "online" and when
 * the tab becomes visible. Realtime payloads are Zod-parsed: they are untrusted.
 */

export const INVENTORY_ENDPOINT = "/api/pos/inventory";
export const LIVE_RECONCILE_MS = 30_000;
export const POLLING_RECONCILE_MS = 8_000;
/** A ledger row older than this may already be taken back by a count, with a row the till does not receive. */
export const LATE_ROW_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;

const OFFLINE_ERROR: RequestError = { code: "NETWORK", message: "Sin conexión: el stock puede no estar actualizado." };
const RETRYING_ERROR: RequestError = { code: "SYNC_FAILED", message: "No se pudo actualizar el stock. Reintentando…" };

export type CatalogMode = "connecting" | "live" | "polling";

export interface LiveCatalogSnapshot extends CatalogState {
  mode: CatalogMode;
  /** epoch ms of the last successful reconciliation (null = only the server-rendered snapshot). */
  lastSyncAt: number | null;
  /**
   * When the request that brought `closing` was sent, on this device's clock: what was charged from then on may not be
   * in it. null while there is no closing.
   */
  polledAt: number | null;
  /**
   * Why the last reconciliation failed (Spanish message), null when it succeeded.
   * A session error (isSessionError) means the PIN must be entered again.
   */
  syncError: RequestError | null;
  /** The feature switches as last received from the server; undefined while none arrived. */
  features: readonly FeatureOverride[] | undefined;
  /** The shop's evening as last received; null before the first one. */
  closing: ClosingInfo | null;
}

interface ChangePayload {
  eventType: string;
  new: unknown;
  old: unknown;
}

export interface LiveCatalogDeps {
  /** Browser Supabase client, or null when not configured. */
  getClient?: () => SupabaseClient<Database> | null;
  realtimeAvailable?: () => boolean;
  fetchImpl?: FetchLike;
  now?: () => number;
  /** When `initial` was read, on this device's clock, if that was not just now. */
  drawnAt?: number;
  /** The time in the shop, right also on a tablet whose clock is wrong. */
  shopTime?: () => number;
  /** The till's shop: the poll brings its closing, and what a switch makes the server withhold is kept until the till applies it. */
  shopId?: ShopId;
  /** The owner looks at the closing of this day: the poll brings that one instead of today's. */
  day?: string;
  /** Around each poll: what `started` returns is given back with what the poll brought. */
  polls?: PollListener;
}

export interface PollListener {
  /** What the tablet says of itself with the poll, to add to its address: "&device=…". */
  words?(shopId: ShopId): string;
  started(): number;
  arrived(started: number, poll: TillPoll): void;
}

export class LiveCatalogStore {
  private snap: LiveCatalogSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly deps: LiveCatalogDeps;
  private started = false;
  private client: SupabaseClient<Database> | null = null;
  private channel: RealtimeChannel | null = null;
  private subscribed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<void> | null = null;
  /** The poll that starts once the one in flight is over. */
  private following: Promise<void> | null = null;
  /**
   * Product/transfer changes received while a reconciliation request is in
   * flight (null otherwise); replayed onto its snapshot, which may predate them.
   * Bounded by the request timeout.
   */
  private inflightChanges: CatalogChange[] | null = null;

  constructor(initial: TillPoll, deps: LiveCatalogDeps = {}) {
    this.deps = deps;
    this.snap = { ...catalogFromSnapshot(initial), mode: "connecting", lastSyncAt: null, polledAt: initial.closing ? (deps.drawnAt ?? (deps.now ?? Date.now)()) : null, syncError: null, features: initial.features, closing: initial.closing ?? null };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): LiveCatalogSnapshot => this.snap;

  private emit(next: LiveCatalogSnapshot): void {
    if (next === this.snap) return;
    this.snap = next;
    for (const l of this.listeners) l();
  }

  private update(fn: (s: CatalogState) => CatalogState): void {
    const current = this.snap;
    const next = fn(current);
    if (next === current) return;
    this.emit({ ...current, ...next });
  }

  private isLive(): boolean {
    const available = this.deps.realtimeAvailable ? this.deps.realtimeAvailable() : true;
    return this.subscribed && available;
  }

  private refreshMode(): void {
    const mode: CatalogMode = this.channel === null || !(this.deps.realtimeAvailable?.() ?? true) ? "polling" : this.subscribed ? "live" : "connecting";
    if (mode !== this.snap.mode) this.emit({ ...this.snap, mode });
  }

  // -- lifecycle ------------------------------------------------------------

  readonly start = (): void => {
    if (this.started) return;
    this.started = true;
    this.openChannel();
    this.refreshMode();
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onWake);
      document.addEventListener("visibilitychange", this.onVisibility);
    }
    this.schedule();
  };

  readonly stop = (): void => {
    if (!this.started) return;
    this.started = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onWake);
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    this.closeChannel();
  };

  private readonly onWake = (): void => {
    void this.reconcile();
  };

  private readonly onVisibility = (): void => {
    if (document.visibilityState === "visible") void this.reconcile();
  };

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.started) return;
    const delay = this.isLive() ? LIVE_RECONCILE_MS : POLLING_RECONCILE_MS;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.reconcile();
    }, delay);
  }

  // -- realtime -------------------------------------------------------------

  private openChannel(): void {
    let client: SupabaseClient<Database> | null = null;
    try {
      client = this.deps.getClient ? this.deps.getClient() : null;
    } catch {
      client = null;
    }
    if (!client) return;
    this.client = client;
    const topic = `pos-live-${Math.random().toString(36).slice(2, 10)}`;
    this.channel = client
      .channel(topic)
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, (p: ChangePayload) => this.onProduct(p))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "inventory_ledger" }, (p: ChangePayload) => this.onLedger(p))
      .on("postgres_changes", { event: "*", schema: "public", table: "stock_transfers" }, (p: ChangePayload) => this.onTransfer(p))
      .subscribe((status) => this.onChannelStatus(status));
  }

  private closeChannel(): void {
    const channel = this.channel;
    this.channel = null;
    this.subscribed = false;
    if (channel && this.client) {
      void this.client.removeChannel(channel).catch(() => undefined);
    }
  }

  private onChannelStatus(status: string): void {
    if (!this.started) return;
    if (status === "SUBSCRIBED") {
      if (this.deps.realtimeAvailable && !this.deps.realtimeAvailable()) {
        // Connected with the anon key only: RLS will deliver nothing, so poll instead.
        this.closeChannel();
        this.refreshMode();
        this.schedule();
        return;
      }
      this.subscribed = true;
      this.refreshMode();
      // Changes committed before (or while) we were disconnected were not delivered.
      void this.reconcile();
      return;
    }
    this.subscribed = false;
    this.refreshMode();
    this.schedule();
  }

  private applyChange(change: CatalogChange): void {
    this.inflightChanges?.push(change);
    this.update((s) => applyCatalogChange(s, change));
  }

  private onProduct(payload: ChangePayload): void {
    if (payload.eventType === "DELETE") {
      const old = DeletedRowSchema.safeParse(payload.old);
      if (old.success) this.applyChange({ kind: "product-deleted", id: old.data.id });
      return;
    }
    const parsed = ProductSchema.safeParse(payload.new);
    if (!parsed.success) {
      log.warn("pos.live_catalog.malformed_change", { table: "products", issues: zodSummary(parsed.error) });
      return;
    }
    // Goods sold by the unit come with a later version; here they would be a tile at 0,00 €/kg (DECISIONS 97).
    if (parsed.data.sold_by === "unit") return;
    this.applyChange({ kind: "product", product: parsed.data });
  }

  private onLedger(payload: ChangePayload): void {
    const parsed = LedgerEventSchema.safeParse(payload.new);
    if (!parsed.success) {
      log.warn("pos.live_catalog.malformed_change", { table: "inventory_ledger", issues: zodSummary(parsed.error) });
      return;
    }
    const { happened_at } = parsed.data;
    const age = happened_at ? (this.deps.shopTime ?? Date.now)() - Date.parse(happened_at) : 0;
    if (age > LATE_ROW_MS) {
      void this.refresh();
      return;
    }
    this.applyLedger(parsed.data);
  }

  private onTransfer(payload: ChangePayload): void {
    if (payload.eventType === "DELETE") {
      const old = DeletedRowSchema.safeParse(payload.old);
      if (old.success) this.applyChange({ kind: "transfer-deleted", id: old.data.id });
      return;
    }
    const parsed = StockTransferSchema.safeParse(payload.new);
    if (!parsed.success) {
      log.warn("pos.live_catalog.malformed_change", { table: "stock_transfers", issues: zodSummary(parsed.error) });
      return;
    }
    this.applyChange({ kind: "transfer", transfer: parsed.data });
  }

  /**
   * Applies a ledger row this till just wrote (e.g. a merma) without waiting for
   * Realtime. Keyed by the ledger id, so the later Realtime INSERT and any
   * snapshot that already contains the row are not counted twice.
   */
  readonly applyLedger = (event: LedgerEvent): void => {
    this.update((s) => applyLedgerToCatalog(s, event));
  };

  // -- reconciliation -------------------------------------------------------

  /** Replaces the state with a fresh server snapshot (coalesces concurrent calls). */
  readonly reconcile = (): Promise<void> => {
    if (this.inflight) return this.inflight;
    this.inflightChanges = [];
    this.inflight = this.fetchSnapshot().finally(() => {
      this.inflight = null;
      this.inflightChanges = null;
      this.schedule();
    });
    return this.inflight;
  };

  /** A poll that starts now or later: one already on its way may have been read before what the caller has just sent. */
  readonly refresh = (): Promise<void> => {
    if (!this.inflight) return this.reconcile();
    this.following ??= this.inflight.then(() => {
      this.following = null;
      return this.reconcile();
    });
    return this.following;
  };

  private async fetchSnapshot(): Promise<void> {
    const { shopId, day, polls } = this.deps;
    const started = polls?.started() ?? 0;
    const sentAt = (this.deps.now ?? Date.now)();
    const result = await requestJson(shopId === undefined ? INVENTORY_ENDPOINT : `${INVENTORY_ENDPOINT}?v=2&shop=${shopId}${day === undefined ? "" : `&day=${day}`}${polls?.words?.(shopId) ?? ""}`, {
      method: "GET",
      schema: TillPollResponseSchema,
      timeoutMs: FETCH_TIMEOUT_MS,
      fetchImpl: this.deps.fetchImpl,
    });
    if (!result.ok) {
      this.setSyncError(syncErrorOf(result));
      return;
    }
    if (!this.started) return;
    // Also the goods sold by unit: the till leaves them out itself while their switch is off (tillProducts).
    const poll = result.data;
    const current = this.snap;
    // Unchanged switches keep the same array, so the till re-renders nothing for them.
    const features = sameSwitches(current.features, poll.features) ? current.features : poll.features ?? current.features;
    let next: CatalogState = catalogFromSnapshot(poll, current.recentEvents, this.inflightChanges ?? []);
    if (shopId !== undefined && features !== undefined) next = keepWithheld(current, next, features, shopId);
    this.emit({ ...next, features, closing: poll.closing ?? current.closing, polledAt: poll.closing ? sentAt : current.polledAt, mode: current.mode, lastSyncAt: (this.deps.now ?? Date.now)(), syncError: null });
    // After the new day is there, so that an entry is always in one of the two.
    polls?.arrived(started, poll);
  }

  private setSyncError(error: RequestError): void {
    const current = this.snap.syncError;
    if (current?.code !== error.code || current.message !== error.message) this.emit({ ...this.snap, syncError: error });
  }
}

function sameSwitches(a: readonly FeatureOverride[] | undefined, b: readonly FeatureOverride[] | undefined): boolean {
  return a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

/** The banner text for a failed reconciliation. The stock on screen stays as it was. */
function syncErrorOf(result: { status: number | null } & RequestError): RequestError {
  if (result.status === null) return OFFLINE_ERROR;
  // "Sesión caducada. Introduce el PIN." / "Este dispositivo no tiene acceso a esta tienda.": the till offers the PIN screen.
  if (isSessionError(result)) return { code: result.code, message: result.message };
  if (result.code === "INVALID_RESPONSE") log.warn("pos.live_catalog.invalid_snapshot", { status: result.status });
  return RETRYING_ERROR;
}
