import { describe, expect, it } from "vitest";
import { asRole, createProduct, createTestDb, expectPgError, rows, setupTestDb, value } from "./helpers";

/**
 * Production calendar (supabase/migrations/20261216000100_calendar.sql, 20261228210000_calendar_2027_official.sql) and
 * public.v_calendar_events (pattern resolution). No seed: this is what a fresh
 * production database looks like before the first factura.
 */
const db = setupTestDb();

interface ViewRow {
  event_date: string;
  event_name: string;
  multiplier: string;
  categories: string[];
  products: string[];
  patterns: string[];
  closed: boolean;
}

const VIEW_COLUMNS = `event_date::text, event_name, demand_multiplier::text as multiplier, affected_categories as categories,
  affected_product_ids::text[] as products, affected_product_patterns as patterns, shops_closed as closed`;

const viewRows = (where: string, params: unknown[] = []) =>
  rows<ViewRow>(db(), `select ${VIEW_COLUMNS} from public.v_calendar_events where ${where} order by event_date, event_name`, params);

/** Null while the calendar reaches three months ahead of `today`; then what to do. */
function calendarAlarm(last: string, today: string): string | null {
  const ahead = new Date(`${today}T00:00:00Z`);
  ahead.setUTCMonth(ahead.getUTCMonth() + 3);
  if (last >= ahead.toISOString().slice(0, 10)) return null;
  const year = Number(last.slice(0, 4)) + 1;
  return `The holiday calendar ends on ${last}. Add ${year} from the official lists (BOA) in a new migration: docs/DATABASE.md, "Holiday calendar". Without it the shop's buying advice forgets the fiestas and the public demo trades on holidays.`;
}

describe("the end of the calendar", () => {
  it("is more than three months away", async () => {
    const last = await value<string>(db(), "(select max(event_date)::text from public.calendar_events)");
    expect(calendarAlarm(last, new Date().toISOString().slice(0, 10))).toBeNull();
  });

  it("is announced from October of its last year, when Aragón's list for the next one is out", () => {
    expect(calendarAlarm("2027-12-31", "2027-09-30")).toBeNull();
    expect(calendarAlarm("2027-12-31", "2027-10-01")).toContain("Add 2028");
  });
});

describe("production calendar migration", () => {
  it("ships the 2026-12 .. 2027-12 closures of Spain, Aragón and Zaragoza", async () => {
    const closed = await rows<{ d: string; name: string; multiplier: string }>(
      db(),
      "select event_date::text as d, event_name as name, demand_multiplier::text as multiplier from public.calendar_events where shops_closed order by 1",
    );
    expect(closed.map((c) => `${c.d} ${c.name}`)).toEqual([
      "2026-12-06 Día de la Constitución",
      "2026-12-08 Inmaculada Concepción",
      "2026-12-25 Navidad",
      "2027-01-01 Año Nuevo",
      "2027-01-06 Reyes",
      "2027-01-29 San Valero (Zaragoza)",
      "2027-03-05 Cincomarzada (Zaragoza)",
      "2027-03-25 Jueves Santo",
      "2027-03-26 Viernes Santo",
      "2027-04-23 San Jorge (Aragón)",
      "2027-05-01 Fiesta del Trabajo",
      "2027-08-15 Asunción de la Virgen",
      "2027-08-16 Asunción de la Virgen (traslado)",
      "2027-10-12 Día del Pilar (Fiesta Nacional)",
      "2027-11-01 Todos los Santos",
      "2027-12-06 Día de la Constitución",
      "2027-12-08 Inmaculada Concepción",
      "2027-12-25 Navidad",
    ]);
    expect(closed.every((c) => c.multiplier === "1.00")).toBe(true);
  });

  it("ships the demand events of spec §S5.3 d with the agreed multipliers and no product ids", async () => {
    const demand = await rows<{ d: string; name: string; multiplier: string; categories: string[]; patterns: string[] }>(
      db(),
      `select event_date::text as d, event_name as name, demand_multiplier::text as multiplier,
              affected_categories as categories, affected_product_patterns as patterns
         from public.calendar_events
        where not shops_closed and event_name <> 'Fiestas del Pilar'
        order by 1, 2`,
    );
    expect(demand).toEqual([
      { d: "2026-12-24", name: "Nochebuena", multiplier: "1.40", categories: [], patterns: [] },
      { d: "2026-12-31", name: "Nochevieja", multiplier: "1.30", categories: ["Fruta"], patterns: [] },
      { d: "2026-12-31", name: "Nochevieja – uvas", multiplier: "3.50", categories: [], patterns: ["uva%blanca%"] },
      { d: "2027-01-05", name: "Víspera de Reyes", multiplier: "1.30", categories: [], patterns: [] },
      { d: "2027-12-24", name: "Nochebuena", multiplier: "1.40", categories: [], patterns: [] },
      { d: "2027-12-31", name: "Nochevieja", multiplier: "1.30", categories: ["Fruta"], patterns: [] },
      { d: "2027-12-31", name: "Nochevieja – uvas", multiplier: "3.50", categories: [], patterns: ["uva%blanca%"] },
    ]);

    const pilar = await rows<{ d: string; multiplier: string }>(
      db(),
      "select event_date::text as d, demand_multiplier::text as multiplier from public.calendar_events where event_name = 'Fiestas del Pilar' order by 1",
    );
    expect(pilar.map((p) => p.d)).toEqual([
      "2027-10-09", "2027-10-10", "2027-10-11", "2027-10-12", "2027-10-13", "2027-10-14", "2027-10-15", "2027-10-16", "2027-10-17",
    ]);
    expect(pilar.every((p) => p.multiplier === "1.20")).toBe(true);
    expect(await value<number>(db(), "(select count(*)::int from public.calendar_events where cardinality(affected_product_ids) > 0)")).toBe(0);
  });

  it("feeds forecast_inputs.open_days_7d with the real closures", async () => {
    await createProduct(db(), { name: "Producto Calendario" });
    const openDays = (day: string) => value<number>(db(), "(select min(open_days_7d) from public.forecast_inputs($1::date))", [day]);
    expect(await openDays("2026-12-24")).toBe(7); // window 12-17 .. 12-23: no closure
    expect(await openDays("2026-12-26")).toBe(6); // Navidad
    expect(await openDays("2027-01-07")).toBe(5); // Año Nuevo + Reyes
    expect(await openDays("2027-03-27")).toBe(5); // Jueves + Viernes Santo
  });
});

describe("v_calendar_events", () => {
  it("has the columns of calendar_events, in the same order", async () => {
    const columns = (rel: string) =>
      rows<{ c: string }>(
        db(),
        "select column_name::text as c from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position",
        [rel],
      );
    expect(await columns("v_calendar_events")).toEqual(await columns("calendar_events"));
  });

  it("omits a product rule while no product matches it, so it never reads as 'applies to everything'", async () => {
    const fresh = await createTestDb();
    try {
      const names = (await rows<{ n: string }>(fresh, "select event_name as n from public.v_calendar_events where event_date = '2026-12-31' order by 1")).map((r) => r.n);
      expect(names).toEqual(["Nochevieja"]);
      expect(await value<number>(fresh, "(select count(*)::int from public.v_calendar_events)")).toBe(32);

      // The first factura creates the product: the rule appears, resolved to it.
      const grapes = await createProduct(fresh, { name: "Uva Blanca", active: false });
      const resolved = await rows<{ n: string; ids: string[] }>(
        fresh,
        "select event_name as n, affected_product_ids::text[] as ids from public.v_calendar_events where event_name = 'Nochevieja – uvas' order by event_date",
      );
      expect(resolved).toEqual([
        { n: "Nochevieja – uvas", ids: [grapes] },
        { n: "Nochevieja – uvas", ids: [grapes] },
      ]);
    } finally {
      await fresh.close();
    }
  });

  it("resolves patterns case-insensitively and unions them with stored ids, without duplicates", async () => {
    const aledo = await createProduct(db(), { name: "UVA BLANCA Aledo" });
    const seedless = await createProduct(db(), { name: "Uvas blancas sin pepita" });
    await createProduct(db(), { name: "Uva Negra" });
    const kiwi = await createProduct(db(), { name: "Kiwi Gold" });
    await db().query(
      `insert into public.calendar_events (event_date, event_name, demand_multiplier, affected_product_ids, affected_product_patterns)
       values ('2028-01-10', 'Prueba patrones', 2.00, array[$1, $2]::uuid[], array['uva%blanca%', 'UVA%BLANCA%'])`,
      [kiwi, aledo],
    );
    const [row] = await viewRows("event_name = 'Prueba patrones'");
    expect(row.products).toEqual([aledo, seedless, kiwi].sort());
    expect(row.patterns).toEqual(["uva%blanca%", "UVA%BLANCA%"]);
    expect(row.multiplier).toBe("2.00");

    // The production grapes rule now targets both white-grape products.
    const grapes = await viewRows("event_name = 'Nochevieja – uvas'");
    expect(grapes.map((g) => g.products)).toEqual([[aledo, seedless].sort(), [aledo, seedless].sort()]);
  });

  it("keeps targeted rows that still apply through a category, and closures, even when no product matches", async () => {
    await db().query(
      `insert into public.calendar_events (event_date, event_name, affected_categories, affected_product_patterns, shops_closed) values
         ('2028-02-01', 'Solo categoría', '{Verdura}', '{zzz%}', false),
         ('2028-02-02', 'Cierre con patrón', '{}', '{zzz%}', true),
         ('2028-02-03', 'Patrón sin producto', '{}', '{zzz%}', false),
         ('2028-02-04', 'Para todo', '{}', '{}', false)`,
    );
    const out = await viewRows("event_date between '2028-02-01' and '2028-02-04'");
    expect(out.map(({ event_name, categories, products, closed }) => ({ event_name, categories, products, closed }))).toEqual([
      { event_name: "Solo categoría", categories: ["Verdura"], products: [], closed: false },
      { event_name: "Cierre con patrón", categories: [], products: [], closed: true },
      { event_name: "Para todo", categories: [], products: [], closed: false },
    ]);
  });

  it("rejects null or empty patterns", async () => {
    for (const patterns of ["{NULL}", '{""}']) {
      await expectPgError(
        db().query("insert into public.calendar_events (event_date, event_name, affected_product_patterns) values ('2028-03-01', 'Malo', $1::text[])", [patterns]),
        /calendar_events_product_patterns_valid/,
      );
    }
  });

  it("is readable by the POS realtime JWT (security_invoker) and resolves products under its RLS", async () => {
    const staff = { role: "authenticated", app_role: "staff", shop_id: 1 };
    const seen = await asRole(db(), "authenticated", staff, (tx) =>
      value<number>(tx, "(select cardinality(affected_product_ids) from public.v_calendar_events where event_name = 'Prueba patrones')"),
    );
    expect(seen).toBe(3);
    const anonymous = await asRole(db(), "authenticated", { role: "authenticated" }, (tx) =>
      value<number>(tx, "(select count(*)::int from public.v_calendar_events)"),
    );
    expect(anonymous).toBe(0);
  });
});
