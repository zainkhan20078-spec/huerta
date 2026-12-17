import "server-only";
import { z } from "zod";
import { log } from "../log";
import { normalizeShops, type Shop } from "../shops";
import { readRows } from "./read";
import type { ServiceClient } from "./server";
import { DbInt } from "./values";

const ShopRowsSchema = z.array(z.object({ id: DbInt, name: z.string() }));

/** The 3 shops with their configured names (see normalizeShops). Throws DbError. */
export async function loadShops(db: ServiceClient): Promise<Shop[]> {
  return normalizeShops(readRows("shops", ShopRowsSchema, await db.from("shops").select("id, name").order("id")));
}

/**
 * For screens and messages where the names are only labels (launcher, PIN screen, till tab
 * title, the owner's approve action, bot and transfer-alert texts): when the read fails, logs
 * shops.names_unavailable and answers with the spec labels ("Shop 1") instead of failing.
 */
export async function loadShopsOrLabels(db: ServiceClient, source: string): Promise<Shop[]> {
  try {
    return await loadShops(db);
  } catch (err) {
    log.warn("shops.names_unavailable", { source }, err);
    return normalizeShops([]);
  }
}
