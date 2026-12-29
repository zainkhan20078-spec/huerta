import "server-only";
import { BuyingInputsSchema, type BuyingInputs } from "@/lib/buying";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import type { AdviceInputs } from "@/lib/forecast/advice";
import { readAdvice } from "@/lib/forecast/data";
import { callRpc } from "@/lib/supabase/rpc-errors";
import type { ServiceClient } from "@/lib/supabase/server";
import { buildPurchase } from "./build";
import { withCounts } from "./counts-data";
import { withPackaged } from "./packaged";
import type { OrderData, Switches } from "./order";
import type { PurchaseView } from "./types";

/** /admin/compra: the reads and the advice of the 04:30 message (readAdvice, adviceFor), explained. */
export async function loadPurchase(client: ServiceClient, day: string, now: Date, switches: Promise<readonly FeatureOverride[]> = loadFeatureOverrides(client)): Promise<PurchaseView> {
  const read = await readAdvice(client, day, now, switches);
  return withCounts(client, read, await withGoods(client, read, buildPurchase(read), await switches), await switches);
}

/** The packaged goods on the list, while they are used: by each shop's minimum (./reorder.ts). */
export async function withGoods(client: ServiceClient, read: AdviceInputs, view: PurchaseView, overrides: readonly FeatureOverride[]): Promise<PurchaseView> {
  if (!isOn(overrides, "packaged_goods") || view.closed !== null) return view;
  return withPackaged(view, read.buying ?? (await loadBuyingInputs(client, read.day)));
}

export const orderSwitches = (overrides: readonly FeatureOverride[]): Switches => ({ writing: isOn(overrides, "buy_order"), money: isOn(overrides, "buy_budget") });

/** His order for `day` and the last costs (rpc buying_inputs). The owner's only. */
export async function loadBuyingInputs(client: ServiceClient, day: string): Promise<BuyingInputs> {
  return callRpc(client, "buying_inputs", { p_day: day }, BuyingInputsSchema);
}

export function orderDataOf({ order, costs, products, set_by_hand }: BuyingInputs, { day, history, usual }: Pick<AdviceInputs, "day" | "history" | "usual">): OrderData {
  // A count corrects the record: nothing came in with it.
  const received = history.days.filter((d) => d.day === day && d.net_grams + d.sold_grams - (d.count_grams ?? 0) > 0).map((d) => d.product_id);
  return { order, costs, products, received: [...new Set(received)], usual: Object.fromEntries(usual ?? []), byHand: set_by_hand };
}

export interface Ordering {
  /** The calculation alone: the order lies over it in the browser (applyOrder), with what still waits there. */
  view: PurchaseView;
  /** null while both switches are off: the screen is then the released one, and nothing more is read. */
  data: OrderData | null;
  switches: Switches;
}

export async function loadOrdering(client: ServiceClient, day: string, now: Date, overrides: Promise<readonly FeatureOverride[]>): Promise<Ordering> {
  const switches = orderSwitches(await overrides);
  const wanted = switches.writing || switches.money;
  const read = await readAdvice(client, day, now, overrides);
  const inputs = wanted ? (read.buying ?? (await loadBuyingInputs(client, day))) : null;
  return { view: await withCounts(client, read, await withGoods(client, read, buildPurchase(read), await overrides), await overrides), data: inputs === null ? null : orderDataOf(inputs, read), switches };
}
