import { useSyncExternalStore } from "react";
import { z } from "zod";
import type { DraftEdit } from "@/lib/admin/drafts";
import { IvaRateSchema } from "@/lib/contracts";

/**
 * Owner's unsaved price edits, keyed by invoice_line_id, persisted in localStorage.
 * They survive router.refresh(), re-renders with fresh server data and even a page
 * reload at the van; the review screen merges them over the server rows
 * (resolveDraft). Read through useSyncExternalStore (no setState-in-effect, and the
 * server snapshot is empty so hydration never mismatches).
 */

export const DRAFT_EDITS_STORAGE_KEY = "frt.admin.draftEdits.v1";
/** Edits untouched for a week are dropped on the next write. */
export const DRAFT_EDIT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type DraftEditsMap = Readonly<Record<string, DraftEdit>>;

const DraftEditSchema = z.object({
  cost: z.number().finite().min(0),
  markupInput: z.string().max(32),
  priceInput: z.string().max(32),
  source: z.enum(["markup", "price"]),
  isPromo: z.boolean(),
  updatedAt: z.number().finite(),
  iva: IvaRateSchema.optional(),
  shopPrice: z.number().finite().nullable().optional(),
  untouched: z.boolean().optional(),
  offerSet: z.boolean().optional(),
  followShop: z.boolean().optional(),
  unitsPerCase: z.number().int().min(1).max(10_000).optional(),
  offer: z.object({ units: z.number().int().min(2).max(100), price: z.number().finite().positive() }).nullable().optional(),
  min: z.number().int().min(0).max(100_000).nullable().optional(),
});
const DraftEditsSchema = z.record(z.string().max(64), DraftEditSchema);

const EMPTY: DraftEditsMap = Object.freeze({});

/** The subset of the Web Storage API the store needs (injectable for tests). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DraftEditsStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): DraftEditsMap;
  getServerSnapshot(): DraftEditsMap;
  set(lineId: string, edit: DraftEdit, now: number): void;
  remove(lineIds: readonly string[]): void;
  /** Re-reads storage (another tab changed it). */
  reload(): void;
}

export function createDraftEditsStore(getStorage: () => KeyValueStorage | null): DraftEditsStore {
  let snapshot: DraftEditsMap | null = null;
  const listeners = new Set<() => void>();

  const read = (): DraftEditsMap => {
    try {
      const raw = getStorage()?.getItem(DRAFT_EDITS_STORAGE_KEY);
      if (!raw) return EMPTY;
      const parsed = DraftEditsSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : EMPTY;
    } catch {
      return EMPTY;
    }
  };

  const write = (next: DraftEditsMap) => {
    snapshot = next;
    try {
      const storage = getStorage();
      if (storage) {
        if (Object.keys(next).length === 0) storage.removeItem(DRAFT_EDITS_STORAGE_KEY);
        else storage.setItem(DRAFT_EDITS_STORAGE_KEY, JSON.stringify(next));
      }
    } catch {
      // Quota/private mode: keep the in-memory copy; edits still survive refreshes.
    }
    for (const l of listeners) l();
  };

  const getSnapshot = (): DraftEditsMap => {
    snapshot ??= read();
    return snapshot;
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot,
    getServerSnapshot: () => EMPTY,
    set(lineId, edit, now) {
      const next: Record<string, DraftEdit> = {};
      for (const [id, e] of Object.entries(getSnapshot())) if (now - e.updatedAt < DRAFT_EDIT_TTL_MS) next[id] = e;
      next[lineId] = edit;
      write(next);
    },
    remove(lineIds) {
      const current = getSnapshot();
      if (!lineIds.some((id) => id in current)) return;
      const next: Record<string, DraftEdit> = { ...current };
      for (const id of lineIds) delete next[id];
      write(next);
    },
    reload() {
      snapshot = read();
      for (const l of listeners) l();
    },
  };
}

function browserStorage(): KeyValueStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export const draftEditsStore = createDraftEditsStore(browserStorage);

function subscribeWithStorageEvents(listener: () => void): () => void {
  const unsubscribe = draftEditsStore.subscribe(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === DRAFT_EDITS_STORAGE_KEY) draftEditsStore.reload();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    unsubscribe();
    window.removeEventListener("storage", onStorage);
  };
}

/** Current edits map (empty during SSR/hydration, then the persisted edits). */
export function useDraftEdits(): DraftEditsMap {
  return useSyncExternalStore(subscribeWithStorageEvents, draftEditsStore.getSnapshot, draftEditsStore.getServerSnapshot);
}
