import { describe, expect, it } from "vitest";
import { UNKNOWN_SUPPLIER_NAME } from "@/lib/ai/invoice-postprocess";
import {
  createProduct,
  expectPgError,
  expectRpcError,
  ingest,
  invoicePayload,
  one,
  publish,
  rows,
  setupTestDb,
  stockGrams,
  unload,
  value,
} from "./helpers";

const db = setupTestDb();

async function ledgerForLine(lineId: string): Promise<{ shop: number; grams: number }[]> {
  return rows(
    db(),
    `select l.shop_id as shop, l.grams_delta::int as grams
       from public.inventory_ledger l
       join public.unloading_events e on e.id = l.reference_id
      where l.movement_type = 'unloading' and e.invoice_line_id = $1
      order by e.created_at`,
    [lineId],
  );
}

describe("ingest_parsed_invoice", () => {
  it("stores supplier, inactive new products and draft lines in payload order", async () => {
    const res = await ingest(
      db(),
      invoicePayload({
        supplier: "  Mercazaragoza   Demo S.L. ",
        taxId: "b-12.345 678",
        number: "F-2026/001",
        date: "2026-12-10",
        lines: [
          { name: "Uva  Blanca", crates: 4, grams: 20_002, cost: 2.1, price: 2.84, brand: "Uvas Aledo" },
          { name: "Brócoli", category: "Verdura", crates: 3, grams: 18_000, cost: 1.6, price: 2.16, markup: 35, needsReview: true },
          { name: "Cebolla", category: "Hortaliza", crates: 2, grams: 40_000, cost: 0.65, price: 0.88 },
        ],
      }),
    );
    expect(res.duplicate).toBe(false);
    expect(res.lines.map((l) => [l.product_name, l.needs_review])).toEqual([
      ["Uva Blanca", false],
      ["Brócoli", true],
      ["Cebolla", false],
    ]);

    const supplier = await one<{ name: string; tax_id: string }>(
      db(),
      "select s.name, s.tax_id from public.invoices i join public.suppliers s on s.id = i.supplier_id where i.id = $1",
      [res.invoice_id],
    );
    expect(supplier).toEqual({ name: "Mercazaragoza Demo S.L.", tax_id: "B12345678" });

    const invoice = await one<{ status: string; source: string; date: string; paths: string[] }>(
      db(),
      "select status::text, source, invoice_date::text as date, source_image_paths as paths from public.invoices where id = $1",
      [res.invoice_id],
    );
    expect(invoice).toEqual({ status: "draft", source: "ai", date: "2026-12-10", paths: ["invoice-scans/test/1.jpg"] });

    const grape = await one<{ crate: number; price: string; active: boolean; category: string }>(
      db(),
      "select default_crate_weight_grams as crate, current_retail_price_per_kg::text as price, is_active as active, category_bracket::text as category from public.products where id = $1",
      [res.lines[0].product_id],
    );
    expect(grape).toEqual({ crate: 5001, price: "2.84", active: false, category: "Fruta" });

    const line = await one<{ markup: string; brand: string; per_crate: number; status: string; raw: string }>(
      db(),
      "select markup_percent::text as markup, brand_name as brand, weight_per_crate_grams::int as per_crate, status::text, raw_product_name as raw from public.invoice_lines where id = $1",
      [res.lines[0].invoice_line_id],
    );
    expect(line).toEqual({ markup: "35.00", brand: "Uvas Aledo", per_crate: 5000, status: "draft", raw: "UVA  BLANCA" });
  });

  it("detects a re-scanned factura (same supplier + number, any case) and writes nothing", async () => {
    const payload = invoicePayload({ supplier: "Rescan S.L.", number: "abc-1", lines: [{ name: "Kiwi", crates: 2, grams: 20_000, cost: 2, price: 2.7 }] });
    const first = await ingest(db(), payload);
    const counts = await value<string>(db(), "(select count(*) from public.invoice_lines)::text || '/' || (select count(*) from public.products)::text");

    const again = await ingest(db(), { ...payload, invoice_number: "ABC-1" });
    expect(again.duplicate).toBe(true);
    expect(again.invoice_id).toBe(first.invoice_id);
    expect(again.lines).toEqual(first.lines);
    expect(
      await value<string>(db(), "(select count(*) from public.invoice_lines)::text || '/' || (select count(*) from public.products)::text"),
    ).toBe(counts);

    // No invoice number: no de-duplication possible, a new draft is created.
    const noNumber = invoicePayload({ supplier: "Rescan S.L.", lines: [{ name: "Kiwi", crates: 2, grams: 20_000, cost: 2, price: 2.7 }] });
    const a = await ingest(db(), noNumber);
    const b = await ingest(db(), noNumber);
    expect(a.invoice_id).not.toBe(b.invoice_id);
  });

  it("returns duplicate:true when a parallel upload of the same factura wins the insert race", async () => {
    // Single-connection PGlite: simulate the competing request with a test-only trigger
    // that inserts the same (supplier, number) right before ingest's INSERT.
    await db().exec(`
      create function public.test_invoice_race() returns trigger language plpgsql as $$
      begin
        if pg_trigger_depth() = 1 and new.invoice_number = 'RACE-1' then
          insert into public.invoices (supplier_id, invoice_number, source) values (new.supplier_id, 'race-1', 'ai');
        end if;
        return new;
      end $$;
      create trigger test_invoice_race before insert on public.invoices for each row execute function public.test_invoice_race();
    `);
    try {
      const res = await ingest(db(), invoicePayload({ supplier: "Carrera S.L.", number: "RACE-1", lines: [{ name: "Kiwi", crates: 1, grams: 10_000, cost: 2, price: 2.7 }] }));
      expect(res.duplicate).toBe(true);
      expect(res.lines).toEqual([]);
      expect(await value<string>(db(), "(select invoice_number from public.invoices where id = $1)", [res.invoice_id])).toBe("race-1");
    } finally {
      await db().exec("drop trigger test_invoice_race on public.invoices; drop function public.test_invoice_race();");
    }
  });

  it("matches suppliers by tax id first, then by name (and fills a missing tax id)", async () => {
    const one1 = await ingest(db(), invoicePayload({ supplier: "Frutas Pepe", lines: [{ name: "Limón", crates: 1, grams: 15_000, cost: 1, price: 1.35 }] }));
    const one2 = await ingest(db(), invoicePayload({ supplier: "FRUTAS PEPE", taxId: "B99999999", lines: [{ name: "Limón", crates: 1, grams: 15_000, cost: 1, price: 1.35 }] }));
    const one3 = await ingest(db(), invoicePayload({ supplier: "Frutas Pepe Renombrada", taxId: "b99999999", lines: [{ name: "Limón", crates: 1, grams: 15_000, cost: 1, price: 1.35 }] }));
    const suppliers = await rows<{ id: string }>(
      db(),
      "select distinct supplier_id as id from public.invoices where id in ($1, $2, $3)",
      [one1.invoice_id, one2.invoice_id, one3.invoice_id],
    );
    expect(suppliers).toHaveLength(1);
    expect(await value<string>(db(), "(select tax_id from public.suppliers where id = $1)", [suppliers[0].id])).toBe("B99999999");
  });

  it("never attaches a tax id to the shared placeholder supplier of unidentified facturas", async () => {
    const line = [{ name: "Limón", crates: 1, grams: 15_000, cost: 1, price: 1.35 }];
    const supplierOf = async (invoiceId: string) =>
      one<{ id: string; name: string; tax_id: string | null }>(
        db(),
        "select s.id, s.name, s.tax_id from public.invoices i join public.suppliers s on s.id = i.supplier_id where i.id = $1",
        [invoiceId],
      );

    // Created by the first unidentified document (with a tax id read): no tax id stored.
    const first = await supplierOf((await ingest(db(), invoicePayload({ supplier: "Proveedor sin identificar", taxId: "B11111111", lines: line }))).invoice_id);
    expect(first).toMatchObject({ name: "Proveedor sin identificar", tax_id: null });
    // Found by name later: still no tax id, and every unidentified document shares it.
    const second = await supplierOf((await ingest(db(), invoicePayload({ supplier: "PROVEEDOR SIN IDENTIFICAR", taxId: "B22222222", lines: line }))).invoice_id);
    expect(second).toEqual(first);
    // Any other spelling is an ordinary supplier.
    const third = await supplierOf((await ingest(db(), invoicePayload({ supplier: "Proveedor no identificado", taxId: "B44444444", lines: line }))).invoice_id);
    expect(third).toMatchObject({ name: "Proveedor no identificado", tax_id: "B44444444" });

    // A tax id that belongs to a real supplier still identifies it, whatever the name.
    const real = await supplierOf((await ingest(db(), invoicePayload({ supplier: "Frutas Reales S.L.", taxId: "B33333333", lines: line }))).invoice_id);
    const byTax = await supplierOf((await ingest(db(), invoicePayload({ supplier: "Proveedor sin identificar", taxId: "b-33333333", lines: line }))).invoice_id);
    expect(byTax).toEqual(real);
    expect(real.tax_id).toBe("B33333333");
  });

  it("recognises exactly the placeholder name the AI pipeline writes (UNKNOWN_SUPPLIER_NAME)", async () => {
    const isPlaceholder = (name: string) => value<boolean>(db(), "private.is_placeholder_supplier_name($1)", [name]);
    expect(await isPlaceholder(UNKNOWN_SUPPLIER_NAME)).toBe(true);
    expect(await isPlaceholder(` ${UNKNOWN_SUPPLIER_NAME.toUpperCase()} `)).toBe(true);
    expect(await isPlaceholder("Proveedor no identificado")).toBe(false);
  });

  it("never treats two unidentified facturas with the same number as a re-scan", async () => {
    const line = [{ name: "Limón", crates: 1, grams: 15_000, cost: 1, price: 1.35 }];
    const a = await ingest(db(), invoicePayload({ supplier: "Proveedor sin identificar", number: "125", lines: line }));
    const b = await ingest(db(), invoicePayload({ supplier: "Proveedor sin identificar", number: "125", lines: line }));
    expect([a.duplicate, b.duplicate]).toEqual([false, false]);
    expect(b.invoice_id).not.toBe(a.invoice_id);
    expect(await value<string | null>(db(), "(select invoice_number from public.invoices where id = $1)", [b.invoice_id])).toBeNull();
  });

  it("still detects a re-scan when the CIF resolves an unreadable header to a real supplier", async () => {
    const line = [{ name: "Limón", crates: 1, grams: 15_000, cost: 1, price: 1.35 }];
    const original = await ingest(db(), invoicePayload({ supplier: "Cítricos Reales S.L.", taxId: "B55555555", number: "A-77", lines: line }));
    const rescan = await ingest(db(), invoicePayload({ supplier: "Proveedor sin identificar", taxId: "B55555555", number: "A-77", lines: line }));
    expect(rescan.duplicate).toBe(true);
    expect(rescan.invoice_id).toBe(original.invoice_id);
  });

  it("reuses existing products case- and whitespace-insensitively", async () => {
    const existing = await createProduct(db(), { name: "Pimiento Rojo", category: "Hortaliza" });
    const res = await ingest(db(), invoicePayload({ lines: [{ name: "  pimiento   ROJO ", category: "Hortaliza", crates: 1, grams: 5_000, cost: 1.7, price: 2.3 }] }));
    expect(res.lines[0].product_id).toBe(existing);
    expect(res.lines[0].product_name).toBe("Pimiento Rojo");
  });

  it("rejects malformed payloads with INVALID_PAYLOAD and writes nothing", async () => {
    const valid = invoicePayload({ lines: [{ name: "X", crates: 1, grams: 1000, cost: 1, price: 1.35 }] });
    const line = valid.lines[0];
    const bad: unknown[] = [
      "not an object",
      [],
      { ...valid, supplier_name: "   " },
      { ...valid, supplier_name: 42 },
      { ...valid, lines: [] },
      { ...valid, lines: Array.from({ length: 201 }, () => line) },
      { ...valid, lines: [{ ...line, crates_bought: 0 }] },
      { ...valid, lines: [{ ...line, crates_bought: 1.5 }] },
      { ...valid, lines: [{ ...line, crates_bought: 3, total_weight_grams: 2 }] },
      { ...valid, lines: [{ ...line, cost_per_kg: 1.23456 }] },
      { ...valid, lines: [{ ...line, final_retail_price_per_kg: 1000 }] },
      { ...valid, lines: [{ ...line, markup_percent: -100 }] },
      { ...valid, lines: [{ ...line, category_bracket: "Carne" }] },
      { ...valid, lines: [{ ...line, normalized_product_name: "x".repeat(121) }] },
      { ...valid, lines: [{ ...line, needs_review: "yes" }] },
      { ...valid, invoice_date: "2026-02-30" },
      { ...valid, invoice_date: "16/12/2026" },
      { ...valid, source_image_paths: "a.jpg" },
      { ...valid, source_image_paths: [""] },
    ];
    const before = await value<number>(db(), "(select count(*) from public.invoices)::int");
    for (const payload of bad) {
      await expectRpcError(ingest(db(), payload), "INVALID_PAYLOAD");
    }
    expect(await value<number>(db(), "(select count(*) from public.invoices)::int")).toBe(before);
  });
});

describe("unloading events", () => {
  it("records events, maintains crates_unloaded and rejects over-capacity", async () => {
    const { lines } = await ingest(db(), invoicePayload({ lines: [{ name: "Fresa", crates: 10, grams: 20_000, cost: 3, price: 4.05 }] }));
    const lineId = lines[0].invoice_line_id;

    const first = await unload(db(), lineId, 1, 4, 5);
    expect(first).toMatchObject({ crates_unloaded: 4, remaining_unallocated_crates: 6, posted_to_ledger: false });
    const second = await unload(db(), lineId, 2, 6);
    expect(second).toMatchObject({ crates_unloaded: 10, remaining_unallocated_crates: 0 });

    const err = await expectRpcError(unload(db(), lineId, 3, 1), "CRATES_EXCEED_REMAINING");
    expect(err.detail).toContain("Quedan 0");
    expect(await value<number>(db(), "(select crates_unloaded from public.invoice_lines where id = $1)", [lineId])).toBe(10);

    // Bypassing the RPC still cannot over-unload: the line CHECK fires from the trigger.
    await expectPgError(
      db().query("insert into public.unloading_events (invoice_line_id, shop_id, confirmed_crates) values ($1, 3, 1)", [lineId]),
      /invoice_lines_crates_unloaded_range/,
    );
    expect(await stockGrams(db(), 1, lines[0].product_id)).toBe(0);
  });

  it("validates its inputs", async () => {
    const { lines } = await ingest(db(), invoicePayload({ lines: [{ name: "Fresa", crates: 10, grams: 20_000, cost: 3, price: 4.05 }] }));
    const lineId = lines[0].invoice_line_id;
    await expectRpcError(unload(db(), lineId, 1, 0), "INVALID_PAYLOAD");
    await expectRpcError(unload(db(), lineId, 1, 1, -1), "INVALID_PAYLOAD");
    await expectRpcError(unload(db(), lineId, 7, 1), "SHOP_NOT_FOUND");
    await expectRpcError(unload(db(), "00000000-0000-4000-8000-000000000000", 1, 1), "INVOICE_LINE_NOT_FOUND");
    await db().query("update public.shops set is_active = false where id = 2");
    try {
      await expectRpcError(unload(db(), lineId, 2, 1), "SHOP_NOT_FOUND");
    } finally {
      await db().query("update public.shops set is_active = true where id = 2");
    }
  });

  it("keeps events immutable except photo_url and the one-time posting mark", async () => {
    const { lines } = await ingest(db(), invoicePayload({ lines: [{ name: "Fresa", crates: 10, grams: 20_000, cost: 3, price: 4.05 }] }));
    const ev = await unload(db(), lines[0].invoice_line_id, 1, 2);
    await db().query("update public.unloading_events set photo_url = 'unloading-photos/x.jpg' where id = $1", [ev.unloading_event_id]);
    await expectRpcError(
      db().query("update public.unloading_events set confirmed_crates = 3 where id = $1", [ev.unloading_event_id]),
      "UNLOADING_EVENT_IMMUTABLE",
    );
    await expectRpcError(
      db().query("update public.unloading_events set shop_id = 2 where id = $1", [ev.unloading_event_id]),
      "UNLOADING_EVENT_IMMUTABLE",
    );
  });

  it("delete_unloading_event undoes an unposted event only", async () => {
    const { lines } = await ingest(db(), invoicePayload({ lines: [{ name: "Fresa", crates: 10, grams: 20_000, cost: 3, price: 4.05 }] }));
    const lineId = lines[0].invoice_line_id;
    const keep = await unload(db(), lineId, 1, 3);
    const mistake = await unload(db(), lineId, 2, 4);

    const res = await value<{ deleted: boolean; invoice_line_id: string; crates_unloaded: number }>(
      db(),
      "public.delete_unloading_event($1::uuid)",
      [mistake.unloading_event_id],
    );
    expect(res).toEqual({ deleted: true, invoice_line_id: lineId, crates_unloaded: 3 });
    await expectRpcError(value(db(), "public.delete_unloading_event($1::uuid)", [mistake.unloading_event_id]), "UNLOADING_EVENT_NOT_FOUND");
    await expectRpcError(value(db(), "public.delete_unloading_event(null)"), "INVALID_PAYLOAD");

    await publish(db(), [{ invoice_line_id: lineId, final_retail_price_per_kg: 4.05 }]);
    await expectRpcError(value(db(), "public.delete_unloading_event($1::uuid)", [keep.unloading_event_id]), "UNLOADING_ALREADY_POSTED");
    // Direct deletes are blocked by the trigger as well.
    await expectRpcError(db().query("delete from public.unloading_events where id = $1", [keep.unloading_event_id]), "UNLOADING_ALREADY_POSTED");
    // ...and so is re-stamping the posting mark.
    await expectRpcError(
      db().query("update public.unloading_events set posted_to_ledger_at = now() + interval '1 day' where id = $1", [keep.unloading_event_id]),
      "UNLOADING_EVENT_IMMUTABLE",
    );
  });
});

describe("publish_invoice_lines", () => {
  it("posts EXACTLY total_weight_grams across shops with awkward numbers (7 crates, 50003 g, 3/2/2)", async () => {
    const res = await ingest(db(), invoicePayload({ number: "EXACT-1", lines: [{ name: "Tomate Daniela", category: "Hortaliza", crates: 7, grams: 50_003, cost: 1.35, price: 1.82 }] }));
    const line = res.lines[0];
    await unload(db(), line.invoice_line_id, 1, 3);
    await unload(db(), line.invoice_line_id, 2, 2);
    await unload(db(), line.invoice_line_id, 3, 2);
    await db().query("update public.invoice_lines set proposed_image_url = 'product-images/tomate.webp' where id = $1", [line.invoice_line_id]);

    const out = await publish(db(), [{ invoice_line_id: line.invoice_line_id, markup_percent: 76.3, final_retail_price_per_kg: 2.38, is_promo: true }]);
    expect(out.skipped).toEqual([]);
    expect(out.published).toEqual([{ invoice_line_id: line.invoice_line_id, product_id: line.product_id, ledger_rows: 3, grams_posted: 50_003 }]);

    // floor(c * 50003 / 7) at c = 3, 5, 7 -> 21429, 35716, 50003
    expect(await ledgerForLine(line.invoice_line_id)).toEqual([
      { shop: 1, grams: 21_429 },
      { shop: 2, grams: 14_287 },
      { shop: 3, grams: 14_287 },
    ]);

    const product = await one<{ price: string; promo: boolean; image: string; active: boolean }>(
      db(),
      "select current_retail_price_per_kg::text as price, is_promo as promo, image_url as image, is_active as active from public.products where id = $1",
      [line.product_id],
    );
    expect(product).toEqual({ price: "2.38", promo: true, image: "product-images/tomate.webp", active: true });

    const lineRow = await one<{ status: string; markup: string; published: boolean; invoice_status: string; unposted: number }>(
      db(),
      `select l.status::text, l.markup_percent::text as markup, l.published_at is not null as published, i.status::text as invoice_status,
              (select count(*)::int from public.unloading_events e where e.invoice_line_id = l.id and e.posted_to_ledger_at is null) as unposted
         from public.invoice_lines l join public.invoices i on i.id = l.invoice_id where l.id = $1`,
      [line.invoice_line_id],
    );
    expect(lineRow).toEqual({ status: "published", markup: "76.30", published: true, invoice_status: "published", unposted: 0 });
  });

  it("is idempotent: a second publish skips the line and posts nothing", async () => {
    const res = await ingest(db(), invoicePayload({ lines: [{ name: "Kiwi", crates: 2, grams: 20_000, cost: 2, price: 2.7 }] }));
    const lineId = res.lines[0].invoice_line_id;
    await unload(db(), lineId, 1, 2);
    await publish(db(), [{ invoice_line_id: lineId, final_retail_price_per_kg: 2.7 }]);
    const ledgerBefore = await value<number>(db(), "(select count(*) from public.inventory_ledger)::int");

    const again = await publish(db(), [{ invoice_line_id: lineId, final_retail_price_per_kg: 9.99 }]);
    expect(again).toEqual({ published: [], skipped: [{ invoice_line_id: lineId, reason: "ALREADY_PUBLISHED" }] });
    expect(await value<number>(db(), "(select count(*) from public.inventory_ledger)::int")).toBe(ledgerBefore);
    expect(await value<string>(db(), "(select current_retail_price_per_kg::text from public.products where id = $1)", [res.lines[0].product_id])).toBe("2.70");
  });

  it("posts partial unloadings at publish and later unloadings immediately, ending at the exact total", async () => {
    const res = await ingest(db(), invoicePayload({ lines: [{ name: "Patata", category: "Hortaliza", crates: 10, grams: 250_007, cost: 0.48, price: 0.65 }] }));
    const line = res.lines[0];
    await unload(db(), line.invoice_line_id, 1, 4);
    const out = await publish(db(), [{ invoice_line_id: line.invoice_line_id, final_retail_price_per_kg: 0.99 }]);
    expect(out.published[0]).toMatchObject({ ledger_rows: 1, grams_posted: 100_002 });

    const later = await unload(db(), line.invoice_line_id, 2, 5);
    expect(later.posted_to_ledger).toBe(true);
    const last = await unload(db(), line.invoice_line_id, 3, 1);
    expect(last).toMatchObject({ posted_to_ledger: true, remaining_unallocated_crates: 0 });

    const ledger = await ledgerForLine(line.invoice_line_id);
    expect(ledger).toEqual([
      { shop: 1, grams: 100_002 },
      { shop: 2, grams: 125_004 },
      { shop: 3, grams: 25_001 },
    ]);
    expect(ledger.reduce((s, r) => s + r.grams, 0)).toBe(250_007);
  });

  it("publishes an invoice only when all its lines are published; unknown lines are skipped", async () => {
    const res = await ingest(
      db(),
      invoicePayload({
        lines: [
          { name: "Mandarina", crates: 2, grams: 20_000, cost: 1.45, price: 1.96 },
          { name: "Limón", crates: 1, grams: 15_000, cost: 1.2, price: 1.62 },
        ],
      }),
    );
    const [a, b] = res.lines;
    const ghost = "00000000-0000-4000-8000-0000000000aa";
    const out = await publish(db(), [
      { invoice_line_id: ghost, final_retail_price_per_kg: 1 },
      { invoice_line_id: a.invoice_line_id, final_retail_price_per_kg: 1.99 },
    ]);
    expect(out.skipped).toEqual([{ invoice_line_id: ghost, reason: "NOT_FOUND" }]);
    expect(out.published.map((p) => p.invoice_line_id)).toEqual([a.invoice_line_id]);
    expect(out.published[0]).toMatchObject({ ledger_rows: 0, grams_posted: 0 });
    expect(await value<string>(db(), "(select status::text from public.invoices where id = $1)", [res.invoice_id])).toBe("draft");

    await publish(db(), [{ invoice_line_id: b.invoice_line_id, final_retail_price_per_kg: 2.19 }]);
    expect(await value<string>(db(), "(select status::text from public.invoices where id = $1)", [res.invoice_id])).toBe("published");
  });

  it("when a product appears on two lines, the most recently created line sets the product price", async () => {
    const res = await ingest(
      db(),
      invoicePayload({
        lines: [
          { name: "Naranja Doble", crates: 1, grams: 15_000, cost: 1, price: 1.35 },
          { name: "Naranja Doble", crates: 1, grams: 15_000, cost: 1.1, price: 1.49 },
        ],
      }),
    );
    expect(res.lines[0].product_id).toBe(res.lines[1].product_id);
    await publish(db(), [
      { invoice_line_id: res.lines[1].invoice_line_id, final_retail_price_per_kg: 1.79 },
      { invoice_line_id: res.lines[0].invoice_line_id, final_retail_price_per_kg: 1.69 },
    ]);
    expect(await value<string>(db(), "(select current_retail_price_per_kg::text from public.products where id = $1)", [res.lines[0].product_id])).toBe("1.79");
  });

  it("takes the product photo from the newest published line that HAS one (price stays on the newest line)", async () => {
    const twoLines = async (name: string) => {
      const res = await ingest(
        db(),
        invoicePayload({
          lines: [
            { name, crates: 1, grams: 15_000, cost: 1, price: 1.35 },
            { name, crates: 1, grams: 15_000, cost: 1.1, price: 1.49 },
          ],
        }),
      );
      return { older: res.lines[0].invoice_line_id, newer: res.lines[1].invoice_line_id, product: res.lines[0].product_id };
    };
    const setImage = (lineId: string, url: string) =>
      db().query("update public.invoice_lines set proposed_image_url = $2 where id = $1", [lineId, url]);
    const productState = (id: string) =>
      one<{ price: string; image: string | null }>(db(), "select current_retail_price_per_kg::text as price, image_url as image from public.products where id = $1", [id]);

    // Crop confirmed against the OLDER line only.
    const a = await twoLines("Naranja Navel Foto");
    await setImage(a.older, "product-images/navel-older.webp");
    await publish(db(), [
      { invoice_line_id: a.older, final_retail_price_per_kg: 1.69 },
      { invoice_line_id: a.newer, final_retail_price_per_kg: 1.79 },
    ]);
    expect(await productState(a.product)).toEqual({ price: "1.79", image: "product-images/navel-older.webp" });

    // Both lines have a photo: the newest one wins.
    const b = await twoLines("Mandarina Foto");
    await setImage(b.older, "product-images/mandarina-older.webp");
    await setImage(b.newer, "product-images/mandarina-newer.webp");
    await publish(db(), [
      { invoice_line_id: b.older, final_retail_price_per_kg: 2.1 },
      { invoice_line_id: b.newer, final_retail_price_per_kg: 2.2 },
    ]);
    expect(await productState(b.product)).toEqual({ price: "2.20", image: "product-images/mandarina-newer.webp" });

    // No photo on any published line: the product keeps the one it had. Photos of
    // lines that are not part of this publish are ignored.
    const c = await twoLines("Mandarina Foto");
    await setImage(c.older, "product-images/draft-not-published.webp");
    await publish(db(), [{ invoice_line_id: c.newer, final_retail_price_per_kg: 2.3 }]);
    expect(await productState(c.product)).toEqual({ price: "2.30", image: "product-images/mandarina-newer.webp" });
  });

  it("skips ledger rows that would be 0 g (absurd lines) but still marks every event posted", async () => {
    // A line stored before 20261228220000 refused such weights: 3 g over 7 crates.
    await db().exec("alter table public.invoice_lines disable trigger invoice_lines_weight_check");
    const product = await createProduct(db(), { name: "Absurdo" });
    const invoice = await one<{ id: string }>(db(), "insert into public.invoices (source) values ('manual') returning id");
    const { id: lineId } = await one<{ id: string }>(
      db(),
      `insert into public.invoice_lines (invoice_id, product_id, crates_bought, total_weight_grams, cost_per_kg, final_retail_price_per_kg)
       values ($1, $2, 7, 3, 1, 1) returning id`,
      [invoice.id, product],
    );
    await db().exec("alter table public.invoice_lines enable trigger invoice_lines_weight_check");
    for (const shop of [1, 2, 3, 1, 2, 3, 1]) await unload(db(), lineId, shop, 1);
    const out = await publish(db(), [{ invoice_line_id: lineId, final_retail_price_per_kg: 1 }]);
    expect(out.published[0]).toMatchObject({ ledger_rows: 3, grams_posted: 3 });
    expect(await value<number>(db(), "(select count(*) from public.unloading_events where invoice_line_id = $1 and posted_to_ledger_at is null)::int", [lineId])).toBe(0);
  });

  it("never posts a draft line (internal guard of the posting helper)", async () => {
    const res = await ingest(db(), invoicePayload({ lines: [{ name: "Borrador", crates: 2, grams: 2000, cost: 1, price: 1.35 }] }));
    await unload(db(), res.lines[0].invoice_line_id, 1, 1);
    await expectRpcError(value(db(), "private.post_unloading_events($1::uuid)", [res.lines[0].invoice_line_id]), "INVOICE_LINE_NOT_PUBLISHED");
    expect(await stockGrams(db(), 1, res.lines[0].product_id)).toBe(0);
  });

  it("freezes published lines (quantities, cost, status) and forbids deleting them", async () => {
    const res = await ingest(db(), invoicePayload({ lines: [{ name: "Congelada", crates: 1, grams: 1000, cost: 1, price: 1.35 }] }));
    const lineId = res.lines[0].invoice_line_id;
    // Drafts are still editable (fixing an AI misread).
    await db().query("update public.invoice_lines set total_weight_grams = 1200, crates_bought = 2 where id = $1", [lineId]);
    await publish(db(), [{ invoice_line_id: lineId, final_retail_price_per_kg: 1.35 }]);

    for (const change of ["crates_bought = 3", "total_weight_grams = 1", "cost_per_kg = 0.5", "status = 'draft', published_at = null"]) {
      await expectRpcError(db().query(`update public.invoice_lines set ${change} where id = $1`, [lineId]), "INVOICE_LINE_PUBLISHED");
    }
    await db().query("update public.invoice_lines set needs_review = true where id = $1", [lineId]);
    await expectRpcError(db().query("delete from public.invoice_lines where id = $1", [lineId]), "INVOICE_LINE_PUBLISHED");
  });

  it("validates items (INVALID_PAYLOAD)", async () => {
    const id = "00000000-0000-4000-8000-0000000000bb";
    const ok = { invoice_line_id: id, markup_percent: 35, final_retail_price_per_kg: 1, is_promo: false };
    const bad: unknown[] = [
      [],
      {},
      [ok, ok],
      [{ ...ok, is_promo: undefined }],
      [{ ...ok, markup_percent: 1000 }],
      [{ ...ok, final_retail_price_per_kg: 1.001 }],
      [{ ...ok, invoice_line_id: "x" }],
      Array.from({ length: 501 }, () => ok),
    ];
    for (const items of bad) {
      await expectRpcError(value(db(), "public.publish_invoice_lines($1::jsonb)", [JSON.stringify(items)]), "INVALID_PAYLOAD");
    }
  });
});

describe("create_manual_item", () => {
  const base = {
    product_name: "Granada Mollar",
    category_bracket: "Fruta",
    cost_per_kg: 1.9,
    total_weight_grams: 25_001,
    crate_weight_grams: null,
    crates_by_shop: { "1": 2, "2": 0, "3": 3 },
    markup_percent: 40,
    final_retail_price_per_kg: 2.66,
    is_promo: false,
    supplier_name: "Mercado Central Demo",
  };

  it("creates a manual draft with one unloading event per shop that publishes like any other draft", async () => {
    const res = await value<{ invoice_id: string; invoice_line_id: string; product_id: string }>(
      db(),
      "public.create_manual_item($1::jsonb)",
      [JSON.stringify(base)],
    );
    const line = await one<{ crates: number; unloaded: number; source: string; status: string; supplier: string; crate: number; active: boolean }>(
      db(),
      `select l.crates_bought as crates, l.crates_unloaded as unloaded, i.source, l.status::text, s.name as supplier,
              p.default_crate_weight_grams as crate, p.is_active as active
         from public.invoice_lines l
         join public.invoices i on i.id = l.invoice_id
         join public.suppliers s on s.id = i.supplier_id
         join public.products p on p.id = l.product_id
        where l.id = $1`,
      [res.invoice_line_id],
    );
    expect(line).toEqual({ crates: 5, unloaded: 5, source: "manual", status: "draft", supplier: "Mercado Central Demo", crate: 5000, active: false });

    const events = await rows<{ shop: number; crates: number; ai: number | null }>(
      db(),
      "select shop_id as shop, confirmed_crates as crates, ai_detected_crates as ai from public.unloading_events where invoice_line_id = $1 order by created_at",
      [res.invoice_line_id],
    );
    expect(events).toEqual([
      { shop: 1, crates: 2, ai: null },
      { shop: 3, crates: 3, ai: null },
    ]);

    const out = await publish(db(), [{ invoice_line_id: res.invoice_line_id, markup_percent: 40, final_retail_price_per_kg: 2.66 }]);
    expect(out.published[0]).toMatchObject({ ledger_rows: 2, grams_posted: 25_001 });
    expect(await stockGrams(db(), 1, res.product_id)).toBe(10_000);
    expect(await stockGrams(db(), 3, res.product_id)).toBe(15_001);
  });

  it("updates crate weight and category of an existing product from the explicit form values", async () => {
    const existing = await createProduct(db(), { name: "Nuez", category: "Otros", crateWeightGrams: 10_000 });
    const res = await value<{ product_id: string; invoice_id: string }>(db(), "public.create_manual_item($1::jsonb)", [
      JSON.stringify({ ...base, product_name: "nuez", category_bracket: "Frutos Secos", crate_weight_grams: 5000, supplier_name: null }),
    ]);
    expect(res.product_id).toBe(existing);
    const p = await one<{ crate: number; category: string }>(
      db(),
      "select default_crate_weight_grams as crate, category_bracket::text as category from public.products where id = $1",
      [existing],
    );
    expect(p).toEqual({ crate: 5000, category: "Frutos Secos" });
    expect(await value<string | null>(db(), "(select supplier_id::text from public.invoices where id = $1)", [res.invoice_id])).toBeNull();
  });

  it("validates the form payload", async () => {
    const bad: unknown[] = [
      { ...base, crates_by_shop: { "1": 0, "2": 0, "3": 0 } },
      { ...base, crates_by_shop: { tienda: 1 } },
      { ...base, crates_by_shop: { "1": -1 } },
      { ...base, crates_by_shop: [1, 2, 3] },
      { ...base, total_weight_grams: 4 },
      { ...base, product_name: "" },
      { ...base, category_bracket: "Pescado" },
      { ...base, is_promo: null },
      { ...base, cost_per_kg: -1 },
    ];
    for (const payload of bad) {
      await expectRpcError(value(db(), "public.create_manual_item($1::jsonb)", [JSON.stringify(payload)]), "INVALID_PAYLOAD");
    }
    await expectRpcError(
      value(db(), "public.create_manual_item($1::jsonb)", [JSON.stringify({ ...base, crates_by_shop: { "4": 1 } })]),
      "SHOP_NOT_FOUND",
    );
  });
});
