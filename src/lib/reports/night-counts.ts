import "server-only";
import { z } from "zod";
import type { ClosingOverview } from "@/lib/closing/types";
import { readRows } from "@/lib/supabase/read";
import type { ServiceClient } from "@/lib/supabase/server";
import { DbId, DbInt } from "@/lib/supabase/values";
import type { NightCount } from "./night";

/**
 * The evening's counts that could not be right by the record, for the message. Read from the rows themselves and
 * never through day_counts(), which takes too long for a message (DECISIONS 64). Of each shop and product the last
 * count that stands; one that arrived more than a week late says nothing about tonight. (H)
 */

const CountRows = z.array(z.object({ id: DbId, shop_id: DbInt, product_id: DbId, grams: DbInt.nullable(), counted_at: z.string(), seq: DbInt, event_id: DbId.nullable(), doubtful: z.boolean() }));
const EventRows = z.array(z.object({ event_id: DbId, late: z.boolean().nullable(), payload: z.unknown() }));
const LedgerRows = z.array(z.object({ reference_id: DbId.nullable(), grams_delta: DbInt.nullable() }));
const CrateRows = z.array(z.object({ invoice_line_id: DbId.nullable(), confirmed_crates: DbInt }));
const LineRows = z.array(z.object({ id: DbId, product_id: DbId.nullable(), weight_per_crate_grams: DbInt.nullable() }));
const AnsweredSchema = z.object({ items: z.array(z.object({ id: z.string(), answers: z.object({ far_off: z.string().optional() }).optional() })) });

/** Crates that were at the shop then and still have no price: on the shelf, not in the record. Priced since, the record holds them. */
async function unpricedAt(client: ServiceClient, shopId: number, productId: string, at: string): Promise<{ grams: number; crates: number }> {
  const crates = readRows("unloading_events.count", CrateRows, await client.from("unloading_events").select("invoice_line_id, confirmed_crates").eq("shop_id", shopId).lte("created_at", at).is("posted_to_ledger_at", null));
  const ids = crates.flatMap((c) => (c.invoice_line_id === null ? [] : [c.invoice_line_id]));
  if (ids.length === 0) return { grams: 0, crates: 0 };
  const lines = readRows("invoice_lines.count", LineRows, await client.from("invoice_lines").select("id, product_id, weight_per_crate_grams").in("id", ids));
  return crates.reduce(
    (sum, c) => {
      const line = lines.find((l) => l.id === c.invoice_line_id);
      if (line?.product_id !== productId) return sum;
      return { grams: sum.grams + c.confirmed_crates * (line.weight_per_crate_grams ?? 0), crates: sum.crates + c.confirmed_crates };
    },
    { grams: 0, crates: 0 },
  );
}

export async function loadOddCounts(client: ServiceClient, date: string, overview: ClosingOverview["shops"]): Promise<NightCount[]> {
  const rows = readRows(
    "stock_counts.night",
    CountRows,
    await client.from("stock_counts").select("id, shop_id, product_id, grams, counted_at, seq, event_id, doubtful").eq("closing_day", date).is("voided_at", null),
  );
  const last = new Map<string, z.infer<typeof CountRows>[number]>();
  for (const row of [...rows].sort((a, b) => Date.parse(a.counted_at) - Date.parse(b.counted_at) || a.seq - b.seq)) last.set(`${row.shop_id}:${row.product_id}`, row);
  const odd = [...last.values()].filter((c) => c.doubtful && c.grams !== null);
  if (odd.length === 0) return [];
  /** Every count of the evening of that shop and product: together they are what the evening moved. */
  const evening = (c: { shop_id: number; product_id: string }) => rows.filter((r) => r.shop_id === c.shop_id && r.product_id === c.product_id).map((r) => r.id);
  const [events, ledger] = await Promise.all([
    client.from("till_events").select("event_id, late, payload").in("event_id", odd.flatMap((c) => (c.event_id === null ? [] : [c.event_id]))),
    client.from("inventory_ledger").select("reference_id, grams_delta").eq("movement_type", "count").in("reference_id", odd.flatMap(evening)),
  ]);
  const sent = readRows("till_events.counts", EventRows, events);
  const moved = readRows("inventory_ledger.counts", LedgerRows, ledger);
  const made = await Promise.all(
    odd.map(async (c): Promise<NightCount | null> => {
      const event = sent.find((e) => e.event_id === c.event_id);
      if (event?.late) return null;
      const tillOn = overview.find((s) => s.shop_id === c.shop_id)?.till_on ?? true;
      // The record there was before the evening's counts, which is what the server judged it against.
      const mine = new Set(evening(c));
      const record = (c.grams ?? 0) - moved.filter((m) => m.reference_id !== null && mine.has(m.reference_id)).reduce((sum, m) => sum + (m.grams_delta ?? 0), 0);
      const answered = AnsweredSchema.safeParse(event?.payload);
      const unpriced = await unpricedAt(client, c.shop_id, c.product_id, c.counted_at);
      return {
        shopId: c.shop_id,
        productId: c.product_id,
        counted: c.grams ?? 0,
        // Crates without a price are on the shelf too, so they are part of what there should be: as in Cierre.
        record: record + unpriced.grams,
        ...(unpriced.grams > 0 && { unpriced }),
        tillOn,
        asked: answered.success && answered.data.items.some((i) => i.id === c.id && i.answers?.far_off === "yes"),
      };
    }),
  );
  return made.filter((c) => c !== null);
}
