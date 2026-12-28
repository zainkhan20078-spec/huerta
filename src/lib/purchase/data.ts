import "server-only";
import type { FeatureOverride } from "@/lib/features/resolve";
import { readAdvice } from "@/lib/forecast/data";
import type { ServiceClient } from "@/lib/supabase/server";
import { buildPurchase } from "./build";
import type { PurchaseView } from "./types";

/** /admin/compra: the reads and the advice of the 04:30 message (readAdvice, adviceFor), explained. */
export async function loadPurchase(client: ServiceClient, day: string, now: Date, switches?: Promise<readonly FeatureOverride[]>): Promise<PurchaseView> {
  return buildPurchase(await readAdvice(client, day, now, switches));
}
