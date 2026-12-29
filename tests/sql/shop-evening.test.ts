import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadEvenings } from "@/lib/day-close/evenings-data";
import { shopEvening, type UndoKind } from "@/lib/day-close/shop-evening";
import { addDays } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

/** What the owner's row offers to take back is what the database takes back: every kind, by the ids the row holds. */

const DAY = "2026-12-28";
let db: PGlite;
beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await setNow(db, await madridInstant(db, addDays(DAY, -20), "08:00"));
  await setTills(db, [1, 2]);
  await setOpeningDays(db, 3, EVERY_DAY, addDays(DAY, -60));
});
afterAll(() => db.close());

const RPC: Record<UndoKind, (ids: string[]) => [string, unknown[]]> = {
  waste: ([id]) => ["public.void_spoilage($1::uuid)", [id]],
  counts: (ids) => ["public.void_stock_counts($1::uuid[])", [ids]],
  total: ([id]) => ["public.void_scale_booking($1::uuid)", [id]],
  cash: ([id]) => ["public.void_cash_count($1::uuid)", [id]],
};

it("waste, a product counted twice, the total and the drawer", async () => {
  await setNow(db, await madridInstant(db, DAY, "21:15"));
  const kiwi = await createProduct(db, { name: "Kiwi", crateWeightGrams: 10_000 });
  const now = new Date(await madridInstant(db, DAY, "21:15")).toISOString();
  const early = new Date(await madridInstant(db, DAY, "20:44")).toISOString();
  await submitEntry(db, "waste", 3, DAY, { product_id: kiwi, grams: 900, entry: "typed" });
  for (const [grams, counted_at] of [[0, early], [5_000, now]] as const) await submitEntry(db, "counts", 3, DAY, { context: "closing", list: [kiwi], items: [{ id: crypto.randomUUID(), product_id: kiwi, counted_at, grams }] });
  await submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total: 592.4, was_reset: true }] });
  await submitEntry(db, "cash_count", 3, DAY, { opening_float: 100, card_total: 310.15, bizum_total: 24, float_left: 100, counted: 290.85, counted_at: now });
  await submitEntry(db, "day_finish", 3, DAY, {});

  const evening = async () => {
    const read = await loadEvenings(supabaseOver(db), DAY);
    const closing = read?.closings.find((c) => c.shop_id === 3);
    if (!read || !closing) throw new Error("no evening");
    return shopEvening(closing, { shopName: "Tienda 3", now: new Date(now), nameOf: (id) => read.names.get(id) ?? "?", on: () => true, counts: read.counts });
  };
  const before = await evening();
  expect(before.closed).toBe("Cerró a las 21:15.");
  expect(before.steps.map((s) => [s.id, s.word, s.notes.map((n) => n.title)])).toEqual([["waste", "", ["Kiwi"]], ["counts", "Hecho", ["Kiwi"]], ["scale_sales", "Hecho", ["Total apuntado"]], ["cash_count", "Hecho", ["Dinero contado"]]]);

  for (const { undo } of before.steps.flatMap((s) => s.notes)) {
    const [call, args] = RPC[(undo as NonNullable<typeof undo>).kind]((undo as NonNullable<typeof undo>).ids);
    await value(db, call, args);
  }
  const after = await evening();
  expect(after.steps.map((s) => [s.id, s.figure, s.word, s.notes.map((n) => n.undone)])).toEqual([
    ["waste", "nada", "", ["Anulada: 21:15"]],
    ["counts", null, "Sin hacer", ["Anulado: 21:15"]],
    ["scale_sales", null, "Sin hacer", []],
    ["cash_count", null, "Sin hacer", []],
  ]);
  // It stays closed: that hour is a fact of its own.
  expect(after.closed).toBe("Cerró a las 21:15.");
});
