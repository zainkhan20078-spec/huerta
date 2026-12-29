import { z } from "zod";
import { log } from "@/lib/log";
import { localStorageOrNull } from "./charged";

/**
 * What was typed and not yet saved, kept on the tablet at every key, for each shop, day and step. The value
 * on screen never depends on the browser storing it: what cannot be stored stays until the page is closed.
 */

export const DRAFT_PREFIX = "huerta.draft.";
const KEEP_MS = 7 * 24 * 60 * 60_000;

const StoredDraftSchema = z.object({ at: z.number(), value: z.unknown() });

/** `day: null` is for what belongs to no day (the prices for the scale): it stays until it is cleared. */
export function draftKey(shopId: number, day: string | null, step: string): string {
  return `${DRAFT_PREFIX}${shopId}.${day ?? "always"}.${step}`;
}

export class DraftStore {
  /** As stored, or as it would be. null = none. The same object until it changes, as useSyncExternalStore needs. */
  private readonly values = new Map<string, unknown>();
  private readonly listeners = new Set<() => void>();
  private swept = false;

  constructor(
    private readonly storage: () => Storage | null,
    private readonly now: () => number = Date.now,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Not checked yet: the caller's schema decides. */
  get(key: string): unknown {
    if (!this.values.has(key)) this.values.set(key, this.read(key));
    return this.values.get(key) ?? null;
  }

  /** false: it is on screen, but a restart would lose it. */
  set(key: string, value: unknown): boolean {
    this.sweep();
    this.values.set(key, value);
    const stored = this.write(key, JSON.stringify({ at: this.now(), value }));
    this.changed();
    return stored;
  }

  clear(key: string): void {
    this.values.set(key, null);
    this.write(key, null);
    this.changed();
  }

  /** Another tab wrote this key (null = all of them). */
  forget(key: string | null): void {
    if (key === null) this.values.clear();
    else if (!this.values.delete(key)) return;
    this.changed();
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private write(key: string, text: string | null): boolean {
    try {
      const storage = this.storage();
      if (storage === null) return false;
      if (text === null) storage.removeItem(key);
      else storage.setItem(key, text);
      return true;
    } catch (err) {
      log.warn("pos.drafts.not_stored", {}, err);
      return false;
    }
  }

  private read(key: string): unknown {
    try {
      const raw = this.storage()?.getItem(key);
      if (!raw) return null;
      const draft = StoredDraftSchema.parse(JSON.parse(raw));
      return this.isOld(key, draft.at) ? null : draft.value;
    } catch {
      return null;
    }
  }

  private isOld(key: string, at: number): boolean {
    return !key.includes(".always.") && this.now() - at > KEEP_MS;
  }

  /** Once per page: what nobody will open again does not fill the tablet. */
  private sweep(): void {
    if (this.swept) return;
    this.swept = true;
    try {
      const storage = this.storage();
      if (storage === null) return;
      const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k): k is string => k !== null && k.startsWith(DRAFT_PREFIX));
      for (const key of keys) if (this.read(key) === null) storage.removeItem(key);
    } catch (err) {
      log.warn("pos.drafts.not_swept", {}, err);
    }
  }
}

let browserDrafts: DraftStore | null = null;

/** One per tab, for useDraft(). */
export function getBrowserDrafts(): DraftStore {
  if (!browserDrafts) {
    const drafts = new DraftStore(localStorageOrNull);
    window.addEventListener("storage", (event) => {
      if (event.key === null || event.key.startsWith(DRAFT_PREFIX)) drafts.forget(event.key);
    });
    browserDrafts = drafts;
  }
  return browserDrafts;
}
