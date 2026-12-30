import { describe, expect, it } from "vitest";
import { applyMigrations, createTestDb, migrationFiles, readSql, rows } from "./helpers";

/**
 * Every migration is re-runnable, all of them in order (docs/DATABASE.md §6). One of the old ones on
 * its own puts back the functions that a later file has replaced since: exactly those of this list,
 * and running the later files again brings the new ones back. A change of a function in a new file
 * adds a line here.
 */

const REPLACED_LATER: Readonly<Record<string, readonly string[]>> = {
  "20261216000000_init.sql": [
    "public.daily_spoilage", "public.forecast_inputs", "public.report_sales_by_product_shop",
    "private.post_unloading_events", "private.transfer_result", "public.approve_stock_transfer", "public.create_manual_item", "public.ingest_parsed_invoice",
    "public.inventory_snapshot", "public.publish_invoice_lines", "public.record_sale", "public.request_stock_transfer",
    // Their arguments changed: the old ones come back beside the new.
    "private.spoilage_replay", "public.record_spoilage",
  ],
  // Its poll knew no shop: the old one comes back beside the new.
  "20261228200000_feature_switches.sql": ["public.till_snapshot"],
  "20261227000000_cost_surcharge_price_check.sql": ["private.sale_items_snapshot"],
  "20261228100000_day_close.sql": ["public.day_close"],
  "20261228100100_stock_history.sql": ["public.stock_history"],
  "20261228100200_closing_days_and_current_stock.sql": ["private.shop_closed_on", "public.restart_shop_stock", "public.stock_currency"],
  "20261228220000_till_fixes.sql": ["private.stock_transfers_stock_check"],
  "20261229000100_ledger_counts.sql": ["private.inventory_ledger_posted"],
  "20261229000200_units_tax_prices.sql": ["private.sale_items_snapshot", "private.stock_transfers_stock_check"],
  "20261229000500_till_events.sql": ["private.previous_business_day"],
  "20261229000300_shop_days.sql": ["private.till_part_days", "public.product_day_sales", "private.last_unrecorded_day", "private.opening_on", "private.sells_unrecorded", "private.shop_days", "private.stock_basis", "public.inventory_snapshot", "public.product_stock", "public.stock_currency"],
  "20261229000400_invoice_units.sql": ["public.create_manual_item", "public.ingest_parsed_invoice", "public.publish_invoice_lines", "public.set_product_price"],
  "20261230000000_stock_rule.sql": ["private.shop_days", "private.inventory_ledger_posted"],
  "20261230200000_shelf_counts.sql": ["private.apply_counts", "private.count_candidates", "public.day_counts"],
  "20261230300000_scale_totals.sql": ["private.apply_scale_sales", "public.void_scale_booking"],
  "20261230400000_cash.sql": ["private.apply_cash_count", "private.cash_count_in", "private.cash_result_of", "private.note_unused_tablets", "private.silent_tablets", "public.answer_silent_tablet", "public.cash_days"],
  "20261230700000_closing.sql": ["private.closing_day", "private.closing_info", "public.closing_info", "public.till_snapshot"],
  "20261230800000_weighed_reports.sql": ["public.stock_history"],
  "20261230900000_day_close_counts.sql": ["public.day_close"],
  "20261231000000_scale_prices.sql": ["private.switch_times"],
  "20261231100000_buying.sql": ["public.buying_inputs"],
};

const DEFINITIONS = `
  select n.nspname || '.' || p.proname as name, p.oid::regprocedure::text as signature, pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private')
  union all
  select 'view ' || c.relname, c.relname, pg_get_viewdef(c.oid)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'v' and n.nspname in ('public', 'private')
   order by 1, 2`;

describe("re-running one migration", () => {
  it("puts back only what a later one replaces, and the later ones put that right", { timeout: 300_000 }, async () => {
    const db = await createTestDb();
    try {
      const definitions = async () => new Map((await rows<{ name: string; signature: string; definition: string }>(db, DEFINITIONS)).map((r) => [r.signature, r]));
      const before = await definitions();
      const undone: Record<string, string[]> = {};
      const files = migrationFiles();
      for (const [i, file] of files.entries()) {
        await db.exec(readSql(file));
        const after = await definitions();
        const changed = [...after.values()].filter((r) => before.get(r.signature)?.definition !== r.definition).map((r) => r.name);
        if (changed.length > 0) undone[file.replace("supabase/migrations/", "")] = changed.sort();
        // Each of them is written again further on.
        const later = files.slice(i + 1).map(readSql).join("\n");
        for (const name of changed) expect(later, `${file}: ${name}`).toContain(`create or replace function ${name}(`);
        await applyMigrations(db);
        expect(await definitions(), `after ${file} and the rest`).toEqual(before);
      }
      expect(undone).toEqual(Object.fromEntries(Object.entries(REPLACED_LATER).map(([file, names]) => [file, [...names].sort()])));
    } finally {
      await db.close();
    }
  });
});
