import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fixtureScripts, IDS } from "./fixture-schema";
import { anonClient, demoClient, rawRequest, setupDemoEnv, type DemoEnv } from "./helpers";

let env: DemoEnv;
let db: SupabaseClient;

beforeAll(async () => {
  env = await setupDemoEnv(fixtureScripts);
  db = demoClient();
});

afterAll(async () => {
  await env?.cleanup();
});

describe("select", () => {
  it("returns all columns with Postgres JSON types (numeric and bigint as numbers)", async () => {
    const { data, error } = await db.from("products").select("*").eq("id", IDS.naranja).single();
    expect(error).toBeNull();
    expect(data).toMatchObject({
      id: IDS.naranja,
      name: "Naranja",
      category_bracket: "Fruta",
      current_retail_price_per_kg: 1.79,
      default_crate_weight_grams: 15000,
      is_active: true,
      tags: ["citrico", "invierno"],
    });
    expect(typeof data?.created_at).toBe("string");
    expect(String(data?.created_at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?\+00:00$/);

    const big = await db.from("ledger").select("grams_delta").eq("shop_id", 2).single();
    expect(big.data?.grams_delta).toBe(9007199254740000);
    const generated = await db.from("invoice_lines").select("weight_per_crate_grams").eq("id", IDS.line1).single();
    expect(generated.data?.weight_per_crate_grams).toBe(15000);
  });

  it("supports column lists, aliases and casts", async () => {
    const { data, error } = await db
      .from("products")
      .select("id, nombre:name, price:current_retail_price_per_kg::text, grams:default_crate_weight_grams")
      .eq("id", IDS.nuez)
      .single();
    expect(error).toBeNull();
    expect(data).toEqual({ id: IDS.nuez, nombre: "Nuez", price: "7.90", grams: 5000 });
  });

  it("embeds many-to-one as an object (or null) and one-to-many as an array", async () => {
    const { data, error } = await db
      .from("invoice_lines")
      .select(
        "id, crates_bought, products(name, category_bracket), suppliers(name), invoices(invoice_number, invoice_date, suppliers(name)), unloading_events(shop_id, confirmed_crates)",
      )
      .order("created_at", { ascending: true });
    expect(error).toBeNull();
    expect(data).toHaveLength(4);
    const first = data?.[0];
    expect(first).toMatchObject({
      id: IDS.line1,
      products: { name: "Naranja", category_bracket: "Fruta" },
      suppliers: { name: "Frutas Demo del Ebro S.L." },
      invoices: { invoice_number: "F-001", invoice_date: "2026-12-14", suppliers: { name: "Frutas Demo del Ebro S.L." } },
    });
    expect(first?.unloading_events).toHaveLength(2);
    const nuez = data?.find((l) => l.id === IDS.line4);
    expect(nuez?.suppliers).toBeNull();
    expect(nuez?.unloading_events).toEqual([]);
  });

  it("embeds with aliases, !inner, embedded filters, ordering and limits", async () => {
    const { data, error } = await db
      .from("invoices")
      .select("invoice_number, lines:invoice_lines!inner(raw_product_name, status)")
      .eq("invoice_lines.status", "published");
    expect(error).toBeNull();
    expect(data).toEqual([{ invoice_number: "F-002", lines: [{ raw_product_name: "LECHUGA ROMANA", status: "published" }] }]);

    const ordered = await db
      .from("invoices")
      .select("invoice_number, invoice_lines(raw_product_name)")
      .eq("id", IDS.invoice1)
      .order("raw_product_name", { referencedTable: "invoice_lines", ascending: false })
      .limit(1, { referencedTable: "invoice_lines" })
      .single();
    expect(ordered.error).toBeNull();
    expect(ordered.data?.invoice_lines).toEqual([{ raw_product_name: "NARANJA NAVEL" }]);
  });

  it("disambiguates multiple foreign keys with !hint and reports ambiguity", async () => {
    const { data, error } = await db
      .from("stock_transfers")
      .select("id, from:shops!from_shop_id(name), to:shops!stock_transfers_to_shop_id_fkey(name), products(name)")
      .eq("id", IDS.transfer1)
      .single();
    expect(error).toBeNull();
    expect(data).toEqual({ id: IDS.transfer1, from: { name: "Shop 2" }, to: { name: "Shop 1" }, products: { name: "Naranja" } });

    const ambiguous = await db.from("stock_transfers").select("id, shops(name)");
    expect(ambiguous.error?.code).toBe("PGRST201");
    expect(ambiguous.status).toBe(300);
  });

  it("filters: eq/neq/gt/gte/lt/lte/like/ilike/is/in/cs/cd/ov/not", async () => {
    const names = async (q: PromiseLike<{ data: { name: string }[] | null; error: unknown }>) => {
      const { data, error } = await q;
      expect(error).toBeNull();
      return (data ?? []).map((r) => r.name).sort();
    };
    const p = () => db.from("products").select("name");
    expect(await names(p().eq("category_bracket", "Fruta"))).toEqual(["Manzana Golden", "Naranja"]);
    expect(await names(p().neq("is_active", true))).toEqual(["Tomate, Rosa"]);
    expect(await names(p().gt("current_retail_price_per_kg", 4.5))).toEqual(["Nuez"]);
    expect(await names(p().gte("current_retail_price_per_kg", 4.5))).toEqual(["Nuez", "Tomate, Rosa"]);
    expect(await names(p().lt("current_retail_price_per_kg", 1.99))).toEqual(["Naranja"]);
    expect(await names(p().lte("current_retail_price_per_kg", 1.99))).toEqual(["Lechuga", "Naranja"]);
    expect(await names(p().like("name", "Man%"))).toEqual(["Manzana Golden"]);
    expect(await names(p().ilike("name", "%NA%"))).toEqual(["Manzana Golden", "Naranja"]);
    expect(await names(p().is("image_url", null))).toEqual(["Lechuga", "Manzana Golden", "Tomate, Rosa"]);
    expect(await names(p().not("image_url", "is", null))).toEqual(["Naranja", "Nuez"]);
    expect(await names(p().in("name", ["Naranja", "Tomate, Rosa", "Nope"]))).toEqual(["Naranja", "Tomate, Rosa"]);
    expect(await names(p().in("id", []))).toEqual([]);
    expect(await names(p().not("name", "in", '("Naranja","Nuez")'))).toEqual(["Lechuga", "Manzana Golden", "Tomate, Rosa"]);
    expect(await names(p().contains("tags", ["invierno"]))).toEqual(["Manzana Golden", "Naranja"]);
    expect(await names(p().containedBy("tags", ["invierno", "verano"]))).toEqual(["Lechuga", "Manzana Golden", "Tomate, Rosa", "Nuez"].sort());
    expect(await names(p().overlaps("tags", ["verano", "citrico"]))).toEqual(["Naranja", "Tomate, Rosa"]);
    expect(await names(p().gte("id", IDS.lechuga).lte("id", IDS.nuez))).toEqual(["Lechuga", "Nuez", "Tomate, Rosa"]);
    expect(await names(p().filter("name", "eq", "Nuez"))).toEqual(["Nuez"]);
    expect(await names(p().match({ category_bracket: "Fruta", is_active: true }))).toEqual(["Manzana Golden", "Naranja"]);
  });

  it("filters with or=/and= including nested and quoted values", async () => {
    const { data, error } = await db
      .from("stock_transfers")
      .select("id")
      .or(`status.eq.pending,and(status.in.(approved,rejected),resolved_at.gte."2026-12-15T00:00:00.000Z")`)
      .order("requested_at", { ascending: false });
    expect(error).toBeNull();
    expect(data?.map((r) => r.id)).toEqual([IDS.transfer1, IDS.transfer2]);

    const shops = await db.from("stock_transfers").select("id").or("from_shop_id.eq.3,to_shop_id.eq.3").order("id");
    expect(shops.data?.map((r) => r.id)).toEqual([IDS.transfer2, IDS.transfer3]);

    const embedded = await db
      .from("invoices")
      .select("invoice_number, invoice_lines(raw_product_name)")
      .or("raw_product_name.eq.NUEZ,raw_product_name.eq.LECHUGA ROMANA", { referencedTable: "invoice_lines" })
      .eq("id", IDS.invoice2)
      .single();
    expect(embedded.error).toBeNull();
    expect(embedded.data?.invoice_lines).toHaveLength(2);

    const suppliers = await db.from("suppliers").select("name").or('name.eq."Frutas, Moncayo (Demo)",tax_id.eq.B00000001').order("name");
    expect(suppliers.data?.map((s) => s.name)).toEqual(["Frutas Demo del Ebro S.L.", "Frutas, Moncayo (Demo)"]);
  });

  it("orders by several columns with nulls placement, limits and ranges", async () => {
    const { data } = await db
      .from("invoice_lines")
      .select("raw_product_name, brand_name")
      .order("brand_name", { ascending: true, nullsFirst: true })
      .order("raw_product_name", { ascending: false });
    expect(data?.map((r) => r.raw_product_name)).toEqual(["NUEZ", "MANZANA GOLDEN", "NARANJA NAVEL", "LECHUGA ROMANA"]);

    const page = await db.from("products").select("name").order("name").range(1, 2);
    expect(page.data?.map((r) => r.name)).toEqual(["Manzana Golden", "Naranja"]);

    const limited = await db.from("products").select("name").order("name").limit(2);
    expect(limited.data?.map((r) => r.name)).toEqual(["Lechuga", "Manzana Golden"]);
  });

  it("counts with head and with data (Content-Range)", async () => {
    const head = await db.from("products").select("id", { count: "exact", head: true }).eq("is_active", true);
    expect(head.error).toBeNull();
    expect(head.count).toBe(4);
    expect(head.data).toBeNull();

    const paged = await db.from("products").select("name", { count: "exact" }).order("name").range(0, 1);
    expect(paged.error).toBeNull();
    expect(paged.status).toBe(206);
    expect(paged.count).toBe(5);
    expect(paged.data).toHaveLength(2);

    const pastEnd = await db.from("products").select("name", { count: "exact" }).range(10, 12);
    expect(pastEnd.status).toBe(416);
    expect(pastEnd.error?.code).toBe("PGRST103");

    const raw = await rawRequest("rest/v1/products?select=id&order=name", { headers: { Prefer: "count=exact", Range: "1-2" } });
    expect(raw.status).toBe(206);
    expect(raw.headers.get("content-range")).toBe("1-2/5");
  });

  it("single() and maybeSingle()", async () => {
    const one = await db.from("products").select("name").eq("id", IDS.lechuga).single();
    expect(one.data).toEqual({ name: "Lechuga" });

    const none = await db.from("products").select("name").eq("name", "Nada").single();
    expect(none.status).toBe(406);
    expect(none.error?.code).toBe("PGRST116");

    const many = await db.from("products").select("name").single();
    expect(many.error?.code).toBe("PGRST116");

    const maybeNone = await db.from("products").select("name").eq("name", "Nada").maybeSingle();
    expect(maybeNone.error).toBeNull();
    expect(maybeNone.data).toBeNull();

    const maybeOne = await db.from("products").select("name").eq("name", "Nuez").maybeSingle();
    expect(maybeOne.data).toEqual({ name: "Nuez" });
  });

  it("rejects unknown tables, columns and bad syntax with PostgREST errors", async () => {
    const table = await db.from("nope").select("*");
    expect(table.status).toBe(404);
    expect(table.error?.code).toBe("PGRST205");

    const column = await db.from("products").select("nope");
    expect(column.status).toBe(400);
    expect(column.error?.code).toBe("42703");

    const injection = await db.from("products").select('name"; drop table products; --');
    expect(injection.error).not.toBeNull();
    const injectedValue = await db.from("products").select("name").eq("name", "x'; drop table products; --");
    expect(injectedValue.error).toBeNull();
    expect(injectedValue.data).toEqual([]);
    const still = await db.from("products").select("id", { count: "exact", head: true });
    expect(still.count).toBe(5);

    const badUuid = await db.from("products").select("name").eq("id", "not-a-uuid");
    expect(badUuid.status).toBe(400);
    expect(badUuid.error?.code).toBe("22P02");
  });
});

describe("mutations", () => {
  it("inserts one row and returns the representation (201)", async () => {
    const { data, error, status } = await db
      .from("suppliers")
      .insert({ name: "Proveedor Nuevo S.L.", tax_id: "B99999999" })
      .select("id, name, tax_id")
      .single();
    expect(error).toBeNull();
    expect(status).toBe(201);
    expect(data?.name).toBe("Proveedor Nuevo S.L.");
    expect(data?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("inserts arrays: missing keys are NULL by default, DEFAULT with defaultToNull=false", async () => {
    // Like PostgREST: without Prefer missing=default the missing "value" becomes NULL (not null violation).
    const asNull = await db.from("settings").insert([{ key: "n1", value: { n: 1 } }, { key: "n2" }]);
    expect(asNull.error?.code).toBe("23502");

    const { error, status, data } = await db.from("settings").insert([{ key: "a1", value: { n: 1 } }, { key: "a2" }], { defaultToNull: false });
    expect(error).toBeNull();
    expect(status).toBe(201);
    expect(data).toBeNull();
    const rows = await db.from("settings").select("key, value, note").in("key", ["a1", "a2"]).order("key");
    expect(rows.data).toEqual([
      { key: "a1", value: { n: 1 }, note: "default-note" },
      { key: "a2", value: {}, note: "default-note" },
    ]);
  });

  it("upserts with merge and ignore-duplicates, on_conflict", async () => {
    const merged = await db
      .from("settings")
      .upsert({ key: "existing", value: { v: 2 } }, { onConflict: "key" })
      .select("key, value")
      .single();
    expect(merged.error).toBeNull();
    expect(merged.data).toEqual({ key: "existing", value: { v: 2 } });

    const ignored = await db
      .from("settings")
      .upsert([{ key: "existing", value: { v: 3 } }, { key: "fresh", value: { v: 1 } }], { ignoreDuplicates: true })
      .select("key");
    expect(ignored.error).toBeNull();
    expect(ignored.data).toEqual([{ key: "fresh" }]);
    const check = await db.from("settings").select("value").eq("key", "existing").single();
    expect(check.data?.value).toEqual({ v: 2 });
  });

  it("surfaces constraint violations with Postgres codes and statuses", async () => {
    const dup = await db.from("settings").insert({ key: "existing" });
    expect(dup.status).toBe(409);
    expect(dup.error?.code).toBe("23505");

    const check = await db.from("products").insert({ name: "Negativo", current_retail_price_per_kg: -1 });
    expect(check.status).toBe(400);
    expect(check.error?.code).toBe("23514");

    const fk = await db.from("invoices").insert({ supplier_id: "a1000000-0000-4000-8000-000000000099" });
    expect(fk.status).toBe(409);
    expect(fk.error?.code).toBe("23503");

    const unknownColumn = await db.from("settings").insert({ key: "zz", nope: 1 });
    expect(unknownColumn.status).toBe(400);
    expect(unknownColumn.error?.code).toBe("PGRST204");
  });

  it("updates with filters and returns rows; refuses unfiltered updates", async () => {
    const { data, error, status } = await db
      .from("products")
      .update({ current_retail_price_per_kg: 1.95, image_url: null })
      .eq("id", IDS.naranja)
      .eq("is_active", true)
      .select("id, current_retail_price_per_kg, image_url");
    expect(error).toBeNull();
    expect(status).toBe(200);
    expect(data).toEqual([{ id: IDS.naranja, current_retail_price_per_kg: 1.95, image_url: null }]);

    const noMatch = await db.from("products").update({ is_active: true }).eq("id", IDS.tomate).eq("is_active", true).select("id");
    expect(noMatch.data).toEqual([]);

    const minimal = await db.from("products").update({ default_crate_weight_grams: 14000 }).eq("id", IDS.naranja);
    expect(minimal.status).toBe(204);
    expect(minimal.error).toBeNull();

    const unfiltered = await rawRequest("rest/v1/products", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: true }),
    });
    expect(unfiltered.status).toBe(400);
    expect(((await unfiltered.json()) as { code: string }).code).toBe("21000");
  });

  it("deletes with filters and representation", async () => {
    await db.from("settings").insert([{ key: "del-1" }, { key: "del-2" }]);
    const { data, error } = await db.from("settings").delete().like("key", "del-%").select("key");
    expect(error).toBeNull();
    expect(data?.map((r) => r.key).sort()).toEqual(["del-1", "del-2"]);
    const gone = await db.from("settings").select("key", { count: "exact", head: true }).like("key", "del-%");
    expect(gone.count).toBe(0);
  });

  it("rolls back on Prefer: tx=rollback", async () => {
    const { data, error } = await db.from("settings").insert({ key: "rolled-back" }).select("key").rollback();
    expect(error).toBeNull();
    expect(data).toEqual([{ key: "rolled-back" }]);
    const after = await db.from("settings").select("key").eq("key", "rolled-back");
    expect(after.data).toEqual([]);
  });

  it("keeps the anon key read-only", async () => {
    const anon = anonClient();
    const read = await anon.from("products").select("name").eq("id", IDS.nuez).single();
    expect(read.data).toEqual({ name: "Nuez" });
    const write = await anon.from("settings").insert({ key: "anon" });
    expect(write.status).toBe(401);
    const rpc = await anon.rpc("max_ledger_id");
    expect(rpc.status).toBe(401);
  });
});

describe("rpc", () => {
  it("returns jsonb objects with numbers as JS numbers and default args", async () => {
    const { data, error } = await db.rpc("record_unloading", {
      p_invoice_line_id: IDS.line2,
      p_shop_id: 1,
      p_confirmed_crates: 2,
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ crates_unloaded: 2, remaining: 3, cost_per_kg: 1.2, note: null });
    expect(typeof data?.unloading_event_id).toBe("string");
  });

  it("surfaces raise exception codes as error.message (CRATES_EXCEED_REMAINING)", async () => {
    const { data, error, status } = await db.rpc("record_unloading", {
      p_invoice_line_id: IDS.line2,
      p_shop_id: 1,
      p_confirmed_crates: 99,
      p_note: "demasiadas",
    });
    expect(data).toBeNull();
    expect(status).toBe(400);
    expect(error?.code).toBe("P0001");
    expect(error?.message).toBe("CRATES_EXCEED_REMAINING");
    expect(error?.details).toBe("Quedan 3 cajas");
    // The failed call must not have left a partial unloading event behind.
    const events = await db.from("unloading_events").select("id", { count: "exact", head: true }).eq("invoice_line_id", IDS.line2);
    expect(events.count).toBe(1);
  });

  it("returns table functions as arrays, filterable", async () => {
    const { data, error } = await db.rpc("sales_by_shop", { p_from: "2026-12-14", p_to: "2026-12-15" });
    expect(error).toBeNull();
    expect(data).toHaveLength(6);
    expect(data?.[0]).toEqual({ shop_id: 1, day: "2026-12-14", revenue: 10.5, tickets: 1 });

    const filtered = await db.rpc("sales_by_shop", { p_from: "2026-12-14", p_to: "2026-12-15" }).eq("shop_id", 2).order("day", { ascending: false });
    expect(filtered.data?.map((r: { day: string }) => r.day)).toEqual(["2026-12-15", "2026-12-14"]);
  });

  it("returns setof table rows and supports select/embeds on them", async () => {
    const { data, error } = await db.rpc("active_products").select("name, invoice_lines(raw_product_name)").eq("name", "Nuez");
    expect(error).toBeNull();
    expect(data).toEqual([{ name: "Nuez", invoice_lines: [{ raw_product_name: "NUEZ" }] }]);
  });

  it("returns booleans, scalars and void", async () => {
    const first = await db.rpc("claim_event", { p_source: "stripe", p_event_id: "evt_1" });
    expect(first.error).toBeNull();
    expect(first.data).toBe(true);
    const second = await db.rpc("claim_event", { p_source: "stripe", p_event_id: "evt_1" });
    expect(second.data).toBe(false);

    const max = await db.rpc("max_ledger_id");
    expect(max.data).toBe(3);

    const touched = await db.rpc("touch_setting", { p_key: "touched" });
    expect(touched.error).toBeNull();
    expect(touched.status).toBe(204);
    expect(touched.data).toBeNull();
    const row = await db.from("settings").select("value").eq("key", "touched").single();
    expect(row.data?.value).toEqual({ touched: true });
  });

  it("reports unknown functions and bad arguments", async () => {
    const missing = await db.rpc("does_not_exist", { a: 1 });
    expect(missing.status).toBe(404);
    expect(missing.error?.code).toBe("PGRST202");

    const wrongArgs = await db.rpc("record_unloading", { p_invoice_line_id: IDS.line2 });
    expect(wrongArgs.status).toBe(404);
    expect(wrongArgs.error?.code).toBe("PGRST202");

    const badValue = await db.rpc("record_unloading", { p_invoice_line_id: "nope", p_shop_id: 1, p_confirmed_crates: 1 });
    expect(badValue.status).toBe(400);
    expect(badValue.error?.code).toBe("22P02");
  });
});
