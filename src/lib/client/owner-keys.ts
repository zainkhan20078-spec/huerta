import { DRAFT_EDITS_STORAGE_KEY, draftEditsStore } from "@/lib/client/draft-edits-store";
import { log } from "@/lib/log";
import { DRAFT_PREFIX } from "@/lib/offline/drafts";

/**
 * What the owner's screens leave in this browser. It goes with "Salir" and when staff enter, so that a tablet he has used
 * holds none of his figures. His own PIN after a session that ran out keeps it: he goes on where he was.
 *
 * Not here, because it waits to be sent and is his work or the shop's: the sales and entries (IndexedDB "fruterias-pos" and
 * "huerta-outbox", and their stand-in "fruterias-pos.*"), and changes to an order (QUEUE_PREFIX "huerta.pedido."). Nor what
 * is the device's or the till's: its name, its scale, the switches, the till's own drafts and what it charged. The stored
 * pages and what goes with them: lib/offline-pages/copy.ts. The app keeps nothing in sessionStorage.
 */

/** "Descarga": prices typed and not saved, with their cost, are under DRAFT_EDITS_STORAGE_KEY. */

/** "Cierre": takings by shop when he last looked (ChangedSinceSeen). */
export const SEEN_KEY = "huerta.cierre.visto";
/** "Compra": what he has ticked as bought, by day (useTicks). */
export const TICKS_PREFIX = "huerta.compra.";
/** "Añadir productos": lines of a scale's paper not saved yet (ScaleProductsScreen): "huerta.draft.3.2026-12-28.productos". */
export const SCALE_PRODUCTS_STEP = "productos";

export function isOwnersKey(key: string): boolean {
  return key === SEEN_KEY || key === DRAFT_EDITS_STORAGE_KEY || key.startsWith(TICKS_PREFIX) || (key.startsWith(DRAFT_PREFIX) && key.endsWith(`.${SCALE_PRODUCTS_STEP}`));
}

/** Never throws. */
export function forgetOwner(): void {
  try {
    const storage = window.localStorage;
    for (const key of Object.keys(storage)) {
      if (!isOwnersKey(key)) continue;
      storage.removeItem(key);
      // As another tab would tell it: nothing of it stays in the memory of this page either.
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: null, storageArea: storage }));
    }
    draftEditsStore.reload();
  } catch (err) {
    log.warn("owner_keys.not_forgotten", {}, err);
  }
}
