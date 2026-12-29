import { existsSync, readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adviceFor } from "@/lib/forecast/advice";
import { readAdvice } from "@/lib/forecast/data";
import { PACKAGED_GOODS, packagedPicture } from "@/lib/public-demo/packaged-goods";
import type { DemoShop } from "@/lib/public-demo/engine";
import type { ServiceClient } from "@/lib/supabase/server";
import { buildShop } from "../../scripts/build-public-demo.mjs";
import { DemoShop as Shop } from "@/lib/public-demo/engine";
import { readSql } from "../sql/helpers";
import { Browser, closeAll, open, sql } from "./harness";

/**
 * The demo's catalogue and its trade: invented prices, a calendar it follows, days that add
 * up to the gram and something to act on when closing them.
 */

const demoAt = (iso: string, history?: number): Promise<DemoShop> => open(Date.parse(iso), history);
const rows = sql;
const one = async <T>(shop: DemoShop, text: string): Promise<T> => (await sql<T>(shop, text))[0];
const scalar = async <T>(shop: DemoShop, expression: string): Promise<T> => (await one<{ v: T }>(shop, `select ${expression} as v`)).v;

afterAll(closeAll);

const DAY = (column: string) => `(${column} at time zone 'Europe/Madrid')::date`;

describe("catalogue", () => {
  let pg: DemoShop;
  beforeAll(async () => {
    pg = await demoAt("2027-03-10T12:00:00Z");
  }, 300_000);

  it("has about 120 products on sale at any time of year, sold by weight, some only in season", async () => {
    const all = await one<{ total: number; active: number }>(pg, "select count(*)::int as total, count(*) filter (where is_active)::int as active from public.products");
    expect(all.total).toBeGreaterThanOrEqual(135);
    expect(all.active).toBeGreaterThanOrEqual(100);
    expect(all.active).toBeLessThan(all.total);
  });

  it("charges and pays nothing that supabase/seed.sql or the local fixtures say for that product", async () => {
    const seed = readSql("supabase/seed.sql");
    const fixtures = readFileSync("src/lib/demo/ai-fixtures.ts", "utf8");
    const theirs = new Map<string, number[]>();
    const add = (name: string, ...values: number[]) => theirs.set(name.toLowerCase(), [...(theirs.get(name.toLowerCase()) ?? []), ...values]);
    // products: (id, name, category, crate, price, active); published lines: (name, raw, brand, crates, grams, cost, price, …)
    for (const m of seed.matchAll(/\('b1[0-9a-f-]+',\s*'([^']+)',\s*'[^']+',\s*\d+,\s*([\d.]+)/g)) add(m[1], Number(m[2]));
    for (const m of seed.matchAll(/\('([^']+)',\s*'[^']+',\s*(?:null|'[^']*'),\s*\d+,\s*\d+,\s*([\d.]+),\s*([\d.]+)/g)) add(m[1], Number(m[2]), Number(m[3]));
    for (const m of seed.matchAll(/'normalized_product_name', '([^']+)',[\s\S]*?'cost_per_kg', ([\d.]+), 'final_retail_price_per_kg', ([\d.]+)/g)) add(m[1], Number(m[2]), Number(m[3]));
    for (const m of fixtures.matchAll(/^\s+"?([^":{]+?)"?: \{ category: "[^"]+", crateKg: \d+, costPerKg: ([\d.]+)/gm)) add(m[1], Number(m[2]));
    expect(theirs.size).toBeGreaterThan(20);

    const ours = await rows<{ name: string; price: string; cost: string }>(
      pg,
      "select p.name, p.current_retail_price_per_kg::text as price, d.cost::text as cost from public.products p join demo.products d on d.product_id = p.id",
    );
    let compared = 0;
    for (const p of ours) {
      const values = theirs.get(p.name.toLowerCase());
      if (!values) continue;
      compared++;
      expect([p.name, values.includes(Number(p.price)), values.includes(Number(p.cost))]).toEqual([p.name, false, false]);
      expect(Number(p.cost)).toBeLessThan(Number(p.price));
    }
    expect(compared).toBeGreaterThan(20);
    for (const { name } of await rows<{ name: string }>(pg, "select name from public.suppliers")) expect(seed).not.toContain(name);
  });

  it("writes product names in one way: only the first word and proper names have a capital", async () => {
    // Places, varieties and brands. Everything else describes: "Pimiento rojo", "Uva blanca", "Tomate pera".
    const proper = "Agria Barbastro Blanquilla Bruselas Canarias Cantalupo Conferencia Daniela Embún Empeltre Ercolina Fuentes Fuji Gala Golden Granny Largueta Marcona Medjool Padrón Perona Persimon Piel Raf Reineta Rocha Rosa Royal Sapo Smith".split(" ");
    const wrong = (await rows<{ name: string }>(pg, "select name from public.products where sold_by = 'weight' order by name"))
      .map(({ name }) => name)
      .filter((name) => {
        const [first, ...rest] = name.split(" ");
        return first[0] !== first[0].toUpperCase() || rest.some((word) => (word[0] === word[0].toLowerCase() ? proper.some((p) => p.toLowerCase() === word && word !== "piel" && word !== "rosa") : !proper.includes(word)));
      });
    expect(wrong).toEqual([]);
  });

  it("gets each delivery from the supplier who sells such things, under names nobody has", async () => {
    // Searched on the web on 28 December 2026: no company, brand or place is called Valdecierzo, Riomolinar or Peñazafrán.
    const bought = await rows<{ supplier: string; categories: string[] }>(
      pg,
      `select s.name as supplier, array_agg(distinct p.category_bracket::text order by p.category_bracket::text) as categories
         from public.invoice_lines l join public.suppliers s on s.id = l.supplier_id join public.products p on p.id = l.product_id where l.sold_by = 'weight' group by s.name order by s.name`,
    );
    expect(bought).toEqual([
      { supplier: "Frutas Valdecierzo S.L.", categories: ["Fruta"] },
      { supplier: "Hortalizas Riomolinar S.A.", categories: ["Hortaliza", "Verdura"] },
      { supplier: "Secos y Legumbres Peñazafrán S.L.", categories: ["Frutos Secos", "Otros"] },
    ]);
    const [waiting] = await rows<{ number: string; suppliers: number }>(pg, "select invoice_number as number, (select count(distinct supplier_id) from public.invoice_lines where invoice_id = i.id)::int as suppliers from public.invoices i where status = 'draft'");
    // Wednesday 10 March: the 69th day of the year.
    expect(waiting).toEqual({ number: "2027/308", suppliers: 1 });
    // Nor do they have a tax id that could be somebody's: the control digit is wrong.
    const control = (id: string) => {
      const sum = [...id.slice(1, 8)].reduce((total, digit, i) => total + (i % 2 ? Number(digit) : Math.floor((2 * Number(digit)) / 10) + ((2 * Number(digit)) % 10)), 0);
      return String((10 - (sum % 10)) % 10);
    };
    expect(control("A58818501")).toBe("1"); // the textbook example
    for (const { tax_id } of await rows<{ tax_id: string }>(pg, "select tax_id from public.suppliers")) expect([tax_id, tax_id[8] === control(tax_id)]).toEqual([tax_id, false]);
  });

  it("has a few strong sellers and a long tail, and the usual order for most products", async () => {
    const sold = await rows<{ g: number }>(pg, "select sum(grams_sold)::int as g from public.sale_items where grams_sold is not null group by product_id order by 1 desc");
    const total = sold.reduce((a, r) => a + r.g, 0);
    const top = sold.slice(0, 12).reduce((a, r) => a + r.g, 0);
    expect(top / total).toBeGreaterThan(0.3);
    expect(sold.filter((r) => r.g < sold[0].g / 20).length).toBeGreaterThan(30);
    expect(
      await scalar<number>(pg, "(select (count(distinct b.product_id) * 100 / count(distinct p.id))::int from public.products p left join public.purchase_baselines b on b.product_id = p.id where p.is_active)"),
    ).toBeGreaterThanOrEqual(75);
  });

  it("gives a product a picture only when its file is there", async () => {
    const slugs = ["brocoli", "platano-de-canarias", "pimiento-de-padron", "judia-de-embun", "nispero", "no-such-product"];
    const shop = await Shop.open(new Uint8Array((await buildShop(process.cwd(), slugs)).folder), "s", () => Date.parse("2027-03-10T12:00:00Z"), 0);
    const paths = await rows<{ name: string; image_url: string }>(shop, "select name, image_url from public.products where image_url is not null and sold_by = 'weight' order by name");
    await shop.close();
    expect(paths).toEqual(
      [
        ["Brócoli", "brocoli"],
        ["Judía de Embún", "judia-de-embun"],
        ["Níspero", "nispero"],
        ["Pimiento de Padrón", "pimiento-de-padron"],
        ["Plátano de Canarias", "platano-de-canarias"],
      ].map(([name, slug]) => ({ name, image_url: `/demo/products/${slug}.webp` })),
    );
    // The files of this checkout: each belongs to a product.
    // Those of the packaged goods get their rows when the demo opens (packaged-goods.ts).
    const waiting = new Set(PACKAGED_GOODS.map((g) => packagedPicture(g.name).split("/").pop()));
    const files = existsSync("public/demo/products") ? readdirSync("public/demo/products").filter((f) => f.endsWith(".webp") && !waiting.has(f)).length : 0;
    expect(await scalar<number>(pg, "(select count(image_url)::int from public.products where sold_by = 'weight')")).toBe(files);
  });

  it("stays well inside the API's 1000-row answers", async () => {
    // What the till, the dashboard and the advisor read in one go: products, then products by shop.
    expect(await scalar<number>(pg, "(select count(*)::int from public.products)")).toBeLessThan(500);
    expect(await scalar<number>(pg, "(select count(*)::int from public.v_shop_live_inventory where is_active)")).toBeLessThan(1000);
    expect(await scalar<number>(pg, "(select count(*)::int from public.report_sales_by_product_shop((now() at time zone 'Europe/Madrid')::date - 1))")).toBeLessThan(1000);
  });

  it("sells in multiples of 5 g, in basket weights that depend on the product", async () => {
    expect(await scalar<number>(pg, "(select count(*)::int from public.inventory_ledger where grams_delta % 5 <> 0 and movement_type <> 'unloading')")).toBe(0);
    const average = (name: string) =>
      scalar<number>(pg, `(select avg(i.grams_sold)::int from public.sale_items i join public.products p on p.id = i.product_id where p.name = '${name}' and i.grams_sold <= 6000)`);
    expect(await average("Patata")).toBeGreaterThan(3 * (await average("Ajo")));
  });
});

describe("the stock in the shops", () => {
  interface Level {
    low: number;
    out: number;
    pairs: number;
    best: number;
    days: number;
  }

  it("is low for one product in eight or so, sold out for a few, and several crates of what sells best", async () => {
    const seen: Level[] = [];
    // A Wednesday, a Saturday, a Monday, a Tuesday in summer and a Thursday in autumn; at 11:00, 13:00 and 18:00.
    for (const [day, utc] of [["2027-03-10", 1], ["2027-01-23", 1], ["2026-12-28", 1], ["2027-07-13", 2], ["2027-10-14", 2]] as const) {
      let clock = 0;
      const at = (hour: number) => (clock = Date.parse(`${day}T00:00:00Z`) + (hour - utc) * 3_600_000);
      at(11);
      const shop = await open(() => clock);
      for (const hour of [11, 13, 18]) {
        at(hour);
        await new Browser().client(shop).from("shops").select("id"); // any request brings the trade up to date
        seen.push(
          await one<Level>(
            shop,
            `select count(*)::int as pairs, count(*) filter (where v.remaining_grams <= 0)::int as out,
                    count(*) filter (where v.remaining_grams > 0 and v.remaining_grams < p.default_crate_weight_grams)::int as low,
                    (avg(v.remaining_crates) filter (where d.daily_grams >= 10000))::float8 as best,
                    avg(greatest(v.remaining_grams, 0)::numeric / d.daily_grams)::float8 as days
               from public.v_shop_live_inventory v join public.products p on p.id = v.product_id join demo.products d on d.product_id = p.id
              where v.is_active and v.shop_id <> 3 -- its sales are on its own scale, and in no ledger`,
          ),
        );
      }
    }
    const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    const low = seen.map((s) => (100 * s.low) / s.pairs);
    expect(average(low)).toBeGreaterThan(10);
    expect(average(low)).toBeLessThan(15);
    expect(Math.min(...low)).toBeGreaterThan(5);
    expect(Math.max(...low)).toBeLessThan(20);
    expect(average(seen.map((s) => s.out))).toBeGreaterThan(1);
    expect(Math.max(...seen.map((s) => s.out))).toBeLessThan(15); // of more than 300
    expect(Math.min(...seen.map((s) => s.best))).toBeGreaterThan(2);
    // Fresh produce: about a working week of the slowest things, not a month.
    expect(Math.max(...seen.map((s) => s.days))).toBeLessThan(7);
  });

  it("is asked for by a shop that runs low, from one that has crates to spare", async () => {
    const shop = await demoAt("2027-03-10T08:05:00Z");
    const asked = await rows<{ crates: number; giver: number; asker: number; crate: number }>(
      shop,
      `select t.crates_requested as crates, g.remaining_grams::int as giver, a.remaining_grams::int as asker, p.default_crate_weight_grams as crate
         from public.stock_transfers t join public.products p on p.id = t.product_id
         join public.v_shop_live_inventory g on g.product_id = t.product_id and g.shop_id = t.from_shop_id
         join public.v_shop_live_inventory a on a.product_id = t.product_id and a.shop_id = t.to_shop_id
        where t.status = 'pending'`,
    );
    expect(asked).toHaveLength(2);
    for (const t of asked) {
      expect(t.crates).toBeGreaterThan(0);
      expect(t.asker).toBeLessThan(t.crate);
      expect(t.giver).toBeGreaterThan(t.crates * t.crate);
    }
  });
});

describe("several weeks of trade", () => {
  let pg: DemoShop;
  // Around the new year: closed days (25 December, 1 and 6 January) and the Nochevieja rush.
  beforeAll(async () => {
    pg = await demoAt("2027-01-13T23:00:00Z", 28);
  });

  it("reconciles every day, product and shop to the gram, from the records of each movement", async () => {
    const wrong = await rows(
      pg,
      `with moves as (
         select ${DAY("e.created_at")} as day, e.shop_id, l.product_id,
                (e.confirmed_crates::bigint * l.total_weight_grams / l.crates_bought) as grams
           from public.unloading_events e join public.invoice_lines l on l.id = e.invoice_line_id
          where e.posted_to_ledger_at is not null and l.sold_by = 'weight'
         union all select ${DAY("b.made_at")}, b.shop_id, r.product_id, -r.grams
           from public.scale_report_rows r join public.scale_reports p on p.id = r.report_id join public.scale_bookings b on b.id = p.booking_id where r.grams is not null
         union all select ${DAY("s.created_at")}, s.shop_id, i.product_id, -i.grams_sold
           from public.sale_items i join public.sales s on s.id = i.sale_id where i.grams_sold is not null
         union all select ${DAY("t.resolved_at")}, t.to_shop_id, t.product_id, t.grams_amount from public.stock_transfers t where t.status = 'approved'
         union all select ${DAY("t.resolved_at")}, t.from_shop_id, t.product_id, -t.grams_amount from public.stock_transfers t where t.status = 'approved'
         union all select ${DAY("w.created_at")}, w.shop_id, w.product_id, w.grams_delta from public.inventory_ledger w where w.movement_type = 'spoilage'
       ),
       expected as (select day, shop_id, product_id, sum(grams) as grams from moves group by 1, 2, 3),
       -- Counted: what the shops had the evening before the history begins.
       ledger as (select ${DAY("created_at")} as day, shop_id, product_id, sum(grams_delta) as grams from public.inventory_ledger where movement_type <> 'count' and grams_delta is not null group by 1, 2, 3)
       select * from expected e full join ledger l using (day, shop_id, product_id) where e.grams is distinct from l.grams limit 5`,
    );
    expect(wrong).toEqual([]);
    expect(await scalar<number>(pg, `(select count(distinct ${DAY("created_at")})::int from public.sales)`)).toBeGreaterThanOrEqual(24);
  });

  it("trades on every day the calendar leaves open, and on no other", async () => {
    const days = await rows<{ day: string; closed: boolean; movements: number }>(
      pg,
      `select d::date::text as day, exists (select 1 from public.calendar_events c where c.event_date = d::date and c.shops_closed) as closed,
              (select count(*)::int from public.inventory_ledger l where ${DAY("l.created_at")} = d::date) as movements
         from generate_series(date '2026-12-17', date '2027-01-12', interval '1 day') as d`,
    );
    expect(days.filter((d) => d.closed).map((d) => d.day)).toEqual(["2026-12-25", "2027-01-01", "2027-01-06"]);
    for (const d of days) expect([d.day, d.movements > 0]).toEqual([d.day, !d.closed]);
  });

  it("leaves something to act on when closing each open day, and not too much", async () => {
    const days = await rows<{ day: string; negative: number; soldout: number; high: number; offlist: number; waste: number }>(
      pg,
      `with per as (
         select ${DAY("l.created_at")} as day, l.shop_id, l.product_id, sum(l.grams_delta) as change,
                coalesce(sum(l.grams_delta) filter (where l.grams_delta > 0), 0) as came_in,
                coalesce(-sum(l.grams_delta) filter (where l.movement_type = 'spoilage'), 0) as waste,
                bool_or(l.movement_type = 'sale') as sold
           from public.inventory_ledger l where l.grams_delta is not null group by 1, 2, 3
       ),
       closing as (
         select *, sum(change) over (partition by shop_id, product_id order by day) as closing from per
       )
       select day::text,
              count(*) filter (where closing < 0 and sold)::int as negative,
              count(*) filter (where closing between 0 and 99 and sold)::int as soldout,
              count(*) filter (where waste >= 500 and waste > 0.05 * (closing - change + came_in))::int as high,
              (select coalesce(sum(m.lines), 0)::int from public.daily_price_mismatches(day) m) as offlist,
              count(*) filter (where waste > 0)::int as waste
         from closing where day < date '2027-01-13' group by day order by day`,
    );
    expect(days.length).toBeGreaterThanOrEqual(23);

    const between = (values: number[], low: number, high: number) => {
      // "Most days": at least 9 in 10 within the range, and never absurd.
      expect(values.filter((v) => v >= low && v <= high).length).toBeGreaterThanOrEqual(Math.ceil(values.length * 0.9));
      expect(Math.max(...values)).toBeLessThanOrEqual(high * 2);
    };
    // No shop sells what it does not have (DECISIONS 77).
    expect(days.filter((d) => d.negative > 0)).toEqual([]);
    between(days.map((d) => d.soldout), 1, 22); // about 1 in 20 of the product and shop pairs
    between(days.map((d) => d.high), 1, 6);
    between(days.map((d) => d.offlist), 1, 12);
    between(days.map((d) => d.waste), 4, 30);
  });

  it("sells more on Fridays than on Tuesdays, and far more grapes before Nochevieja", async () => {
    const grams = (day: string, like = "%") =>
      scalar<number>(
        pg,
        `(select coalesce(sum(i.grams_sold), 0)::int from public.sale_items i join public.products p on p.id = i.product_id
           where p.name like '${like}' and ${DAY("i.created_at")} = date '${day}')`,
      );
    expect(await grams("2027-01-08")).toBeGreaterThan(1.25 * (await grams("2027-01-12")));
    expect(await grams("2026-12-30", "Uva blanca")).toBeGreaterThan(1.5 * (await grams("2027-01-12", "Uva blanca")));
  });
});

describe("the buying recommendation", () => {
  async function recommendation(pg: DemoShop, day: string, now: string) {
    return adviceFor(await readAdvice(new Browser().client(pg) as unknown as ServiceClient, day, new Date(now))).result;
  }

  it.each([
    ["a normal weekday", "2027-03-10T05:00:00Z", "2027-03-10", 1],
    ["a Friday", "2027-03-12T05:00:00Z", "2027-03-12", 1.3],
    ["the days before Nochevieja", "2026-12-29T05:00:00Z", "2026-12-29", 0.85],
    ["the days before Reyes", "2027-01-04T05:00:00Z", "2027-01-04", 0.85],
  ])("is sensible for %s", async (_what, now, day, weekdayFactor) => {
    const pg = await demoAt(now);
    const forecast = await recommendation(pg, day, now);
    expect(forecast.closed).toBeNull();
    expect(forecast.day_of_week_factor).toBe(weekdayFactor);
    expect(forecast.products.length).toBeGreaterThan(90);
    // Something to order, differences with the usual order, but not everything out of line.
    expect(forecast.products.filter((p) => p.recommended_crates > 0).length).toBeGreaterThan(8);
    expect(forecast.alerts.length).toBeGreaterThan(5);
    // (A fiesta alerts every product; differences with the usual order must not.)
    expect(forecast.alerts.filter((p) => p.alert_reasons.includes("baseline_delta")).length).toBeLessThan(forecast.products.length * 0.7);
    for (const p of forecast.products) expect([p.product_name, p.recommended_crates <= 60]).toEqual([p.product_name, true]);
    if (day === "2026-12-29") {
      const grapes = forecast.products.find((p) => p.product_name === "Uva blanca")!;
      expect(grapes.fiesta_multiplier).toBe(3.5);
    }
  });

  it("says the shops are closed on a closed day", async () => {
    const pg = await demoAt("2027-01-01T11:00:00Z");
    expect(await recommendation(pg, "2027-01-01", "2027-01-01T11:00:00Z")).toMatchObject({ closed: { event_name: "Año Nuevo" }, products: [] });
    expect(await scalar<number>(pg, `(select count(*)::int from public.sales where ${DAY("created_at")} = date '2027-01-01')`)).toBe(0);
  });
});

describe("what release 1 shows", () => {
  let pg: DemoShop;
  beforeAll(async () => {
    pg = await demoAt("2027-03-10T12:00:00Z");
  }, 300_000);

  it("dates its prices before the history it shows, not at the hour of the build", async () => {
    expect(await scalar(pg, "(select count(*)::int from public.product_prices)")).toBeGreaterThan(0);
    expect(await scalar(pg, "(select count(*)::int from public.product_prices where valid_from >= timestamptz '2027-02-01' and source <> 'publish')")).toBe(0);
    // But for the four on Tienda 3's list, each with the price it had and the one published this morning, and the two of
    // the potato on each day whose paper was typed in (scale-products-day.ts).
    const since = "valid_from >= timestamptz '2027-02-01' and product_id <> (select id from public.products where name = 'Patata')";
    // And the cola's, of this morning.
    expect(await scalar(pg, `(select count(*)::int from public.product_prices where ${since})`)).toBe(9);
  });

  it("has a kiwi 18 % dearer in the waiting delivery, one crate of it left from nine days ago, and nuts at 10 %", async () => {
    const kiwi = await rows(
      pg,
      `select l.status::text, l.cost_per_kg::float8 as cost, l.crates_left as left, i.invoice_date::text as day
         from public.invoice_lines l join public.invoices i on i.id = l.invoice_id join public.products p on p.id = l.product_id
        where p.name = 'Kiwi' and (l.status = 'draft' or l.crates_left > 0) order by l.status::text`,
    );
    expect(kiwi).toEqual([
      { status: "draft", cost: 2.56, left: 5, day: "2027-03-10" },
      { status: "published", cost: 2.17, left: 1, day: "2027-03-01" },
    ]);
    // 2,56 after 2,17: 18 % more. The price on the shelf is the one before.
    expect(Math.round((2.56 / 2.17 - 1) * 100)).toBe(18);
    expect(await scalar(pg, "(select current_retail_price_per_kg::float8 from public.products where name = 'Kiwi')")).toBe(3.65);
    expect((await rows<{ name: string }>(pg, "select name from public.products where iva_percent <> 4 and sold_by = 'weight' order by name")).map((p) => p.name)).toEqual(["Almendra Largueta tostada", "Avellana tostada", "Pistacho tostado"]);
    expect(await scalar(pg, "(select count(*)::int from public.invoice_lines l join public.products p on p.id = l.product_id where l.iva_percent <> p.iva_percent)")).toBe(0);
  });
});
