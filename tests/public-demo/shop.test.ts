import type { PGlite } from "@electric-sql/pglite";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { InventoryRow } from "@/lib/contracts";
import { isOn, type FeatureOverride } from "@/lib/features/resolve";
import { applyLedgerToCatalog, catalogFromSnapshot, stockGrams, type CatalogState } from "@/lib/pos/catalog";
import type { DemoShop } from "@/lib/public-demo/engine";
import { HISTORY_DAYS } from "@/lib/public-demo/trade";
import { VISITOR_RPCS } from "@/lib/public-demo/visitor";
import { Browser, closeAll, NOON, open, read, sql } from "./harness";

afterAll(closeAll);

describe("the invented week", () => {
  it("is what the app's own functions would have written", async () => {
    const shop = await open();
    const [broken] = await sql<Record<string, number>>(
      shop,
      `select
         (select count(*) from sales s where total_amount <> (select sum(line_total) from sale_items i where i.sale_id = s.id))::int as totals,
         (select count(*) from sale_items where line_total <> round(grams_sold * price_per_kg_snapshot / 1000, 2))::int as lines,
         (select count(*) from sale_items i join demo.products d using (product_id) where i.cost_per_kg_snapshot <> private.true_cost(d.cost, d.iva))::int as costs,
         (select count(*) from sale_items i full join (select * from inventory_ledger where movement_type = 'sale' and note is distinct from 'Balanza') l on l.reference_id = i.id
           where i.id is null or l.id is null or l.grams_delta <> -i.grams_sold or l.units_delta <> -i.units_sold or l.created_at <> i.created_at)::int as ledger_of_sales,
         -- What a scale's paper said (scale-products-day.ts).
         (select count(*) from scale_report_rows r full join (select * from inventory_ledger where note = 'Balanza') l on l.reference_id = r.id
           where r.id is null or l.id is null or l.grams_delta <> -r.grams or l.units_delta <> -r.units)::int as ledger_of_the_scale,
         (select count(*) from invoice_lines l where status = 'published' and crates_unloaded <> (select sum(confirmed_crates) from unloading_events e where e.invoice_line_id = l.id))::int as crates,
         (select count(*) from unloading_events e join invoice_lines l on l.id = e.invoice_line_id
           where posted_to_ledger_at is not null and not exists (select 1 from inventory_ledger g where g.reference_id = e.id and coalesce(g.grams_delta = e.confirmed_crates * l.weight_per_crate_grams, g.units_delta = e.confirmed_crates * l.units_per_case)))::int as deliveries,
         (select count(*) from stock_transfers t where status = 'approved' and (select sum(grams_delta) from inventory_ledger g where g.reference_id = t.id) <> 0)::int as transfers,
         (select count(*) from sales where created_at > '2027-01-23T11:30:00Z')::int as future`,
    );
    expect(broken).toEqual({ totals: 0, lines: 0, costs: 0, ledger_of_sales: 0, ledger_of_the_scale: 0, crates: 0, deliveries: 0, transfers: 0, future: 0 });
    // The stock kept beside the ledger, which its own trigger did not see being loaded.
    expect(await sql(shop, "select * from private.stock_levels_check()")).toEqual([]);
  });

  it("follows the weekday and the real holidays, and has something to look at every day", async () => {
    // San Valero (Friday 29 January 2027) is a holiday in Zaragoza.
    const shop = await open(Date.parse("2027-02-01T20:00:00Z"));
    const days = await sql<{ day: string; tickets: number; negative: number; waste: number; old_price: number }>(
      shop,
      `select d::date::text as day,
              (select count(*) from sales where (created_at at time zone 'Europe/Madrid')::date = d)::int as tickets,
              (select count(*) from inventory_ledger where movement_type = 'spoilage' and (created_at at time zone 'Europe/Madrid')::date = d)::int as waste,
              (select coalesce(sum(lines), 0) from daily_price_mismatches(d::date))::int as old_price
         from generate_series('2027-01-25'::date, '2027-02-01', '1 day') d order by d`,
    );
    const tickets = Object.fromEntries(days.map((d) => [d.day, d.tickets]));
    expect(tickets["2027-01-29"]).toBe(0);
    expect(tickets["2027-01-30"]).toBeGreaterThan(tickets["2027-01-28"] * 1.1); // Saturday over Thursday
    expect(tickets["2027-01-26"]).toBeLessThan(tickets["2027-01-28"]); // Tuesday under Thursday
    for (const d of days.filter((x) => x.tickets > 0)) {
      expect(d.tickets).toBeGreaterThan(165); // two shops with a till
      expect(d.waste).toBeGreaterThan(5);
      expect(d.old_price).toBeGreaterThan(0);
    }
    const [{ negative }] = await sql<{ negative: number }>(shop, "select count(*)::int as negative from v_shop_live_inventory where is_active and remaining_grams < 0");
    // No shop of the demo sells what it does not have (DECISIONS 77).
    expect(negative).toBe(0);
  });

  it("is the same on every instance and simply grows with the clock", async () => {
    let clock = NOON - 3 * 3_600_000;
    const [early, late] = [await open(() => clock), await open()];
    const fingerprint = "select count(*)::int as n, md5(string_agg(id::text || total_amount, ',' order by created_at, id)) as h, (select max(id) from inventory_ledger)::int as ledger from sales";
    const before = (await sql<{ n: number }>(early, fingerprint))[0];
    clock = NOON;
    await read(new Browser().client(early).from("shops").select("id")); // any request brings it up to date
    const after = (await sql<{ n: number }>(early, fingerprint))[0];
    expect(after.n).toBeGreaterThan(before.n);
    expect(after).toEqual((await sql(late, fingerprint))[0]);
  });
});

describe("the requests that wait for the manager", () => {
  it("never ask for something that was moved between shops the same day, and come one after the other", async () => {
    for (const day of ["2026-12-28", "2027-01-23", "2027-03-10", "2027-05-04", "2027-07-15", "2027-10-08"]) {
      const shop = await open(Date.parse(`${day}T09:30:00Z`));
      const requests = await sql<{ product: string; at: string; status: string }>(
        shop,
        `select product_id as product, to_char(requested_at at time zone 'Europe/Madrid', 'HH24:MI') as at, status::text from public.stock_transfers where requested_at >= '${day}' order by requested_at, status`,
      );
      const waiting = requests.filter((r) => r.status === "pending");
      expect([day, waiting.map((r) => r.at)]).toEqual([day, ["08:42", "08:55"]]);
      expect(waiting[0].product).not.toBe(waiting[1].product);
      const moved = requests.filter((r) => r.status === "approved").map((r) => r.product);
      expect([day, waiting.filter((r) => moved.includes(r.product))]).toEqual([day, []]);
    }
  });
});

describe("after the last day in the calendar (31 December 2027)", () => {
  // Nobody has added the holidays of 2028 yet: the demo trades on them, and everything else works.
  it.each(["2028-01-01T11:30:00Z", "2028-05-10T09:00:00Z", "2029-08-16T17:00:00Z"])("the demo still works on %s", async (moment) => {
    let clock = Date.parse(moment);
    const shop = await open(() => ++clock);
    expect(shop.day).toBe(moment.slice(0, 10));
    const browser = new Browser();
    const stock = async () => (await read<Snapshot>(browser.client(shop).rpc("inventory_snapshot"))).rows;
    const [first] = (await stock()).filter((row) => row.shop_id === 1 && row.remaining_grams > 2_000);
    await read(browser.client(shop).rpc("record_sale", { p_shop_id: 1, p_payment_method: "card", p_sale_id: crypto.randomUUID(), p_items: [{ product_id: first.product_id, grams_sold: 1_000, price_per_kg: 2 }] }));
    expect((await stock()).find((row) => row.shop_id === 1 && row.product_id === first.product_id)!.remaining_grams).toBe(first.remaining_grams - 1_000);
    expect((await sql<{ days: number }>(shop, "select count(distinct (created_at at time zone 'Europe/Madrid')::date)::int as days from public.sales"))[0].days).toBeGreaterThanOrEqual(HISTORY_DAYS - 2);
  });
});

interface Snapshot {
  max_ledger_id: number;
  rows: { shop_id: number; product_id: string; remaining_grams: number }[];
}

describe("visitors", () => {
  const look = (browser: Browser, shop: DemoShop) =>
    Promise.all([
      read<Snapshot>(browser.client(shop).rpc("inventory_snapshot")),
      read(browser.client(shop).from("stock_transfers").select("*").order("id")),
      read(browser.client(shop).from("invoice_lines").select("*, unloading_events(*)").order("id")),
      read(browser.client(shop).from("sales").select("*, sale_items(*)").order("id").eq("device_id", "till")),
      read(browser.client(shop).rpc("daily_shop_sales", { p_from: "2027-01-23", p_to: "2027-01-23" })),
    ]);

  const orange = async (shop: DemoShop) => (await read<{ id: string }[]>(new Browser().client(shop).from("products").select("id").eq("name", "Naranja")))[0].id;
  /** What Tienda 1 has most of: a crate of it can be given away, also after many sales. */
  const plenty = ({ rows }: Snapshot) => rows.filter((row) => row.shop_id === 1).sort((a, b) => b.remaining_grams - a.remaining_grams)[0].product_id;
  /** Throws produce away in Tienda 1. Returns the number of its ledger row. */
  const waste = async (browser: Browser, shop: DemoShop, product: string, grams: number) =>
    (await read<{ ledger_id: number }>(browser.client(shop).rpc("record_spoilage", { p_event_id: crypto.randomUUID(), p_shop_id: 1, p_product_id: product, p_grams: grams }))).ledger_id;

  it("keep their own changes on any instance, and never see each other's", async () => {
    const [one, two] = [await open(), await open()];
    const [ana, luis] = [new Browser(), new Browser()];
    const untouched = await look(luis, one);
    const product = plenty(untouched[0]);
    const db = ana.client(one);

    await read(db.rpc("record_sale", { p_shop_id: 1, p_payment_method: "cash", p_items: [{ product_id: product, grams_sold: 1230, price_per_kg: 1.5 }], p_sale_id: "11111111-1111-4111-8111-111111111111", p_sold_at: new Date(NOON).toISOString(), p_device_id: "till" }));
    await read(db.rpc("record_spoilage", { p_event_id: "22222222-2222-4222-8222-222222222222", p_shop_id: 2, p_product_id: product, p_grams: 300, p_note: "golpeada <b>" }));
    const request = await read<{ transfer: { id: string } }>(db.rpc("request_stock_transfer", { p_from_shop_id: 1, p_to_shop_id: 3, p_product_id: product, p_crates_requested: 1, p_requested_by: "Caja" }));
    await read(db.rpc("approve_stock_transfer", { transfer_id: request.transfer.id }));
    const drafts = await read<{ id: string; final_retail_price_per_kg: number; markup_percent: number }[]>(db.from("invoice_lines").select("id, final_retail_price_per_kg, markup_percent").eq("status", "draft"));
    const event = await read<{ unloading_event_id: string }>(db.rpc("record_unloading_event", { p_invoice_line_id: drafts[0].id, p_shop_id: 2, p_confirmed_crates: 2 }));
    await read(db.rpc("delete_unloading_event", { p_event_id: event.unloading_event_id }));
    await read(db.rpc("record_unloading_event", { p_invoice_line_id: drafts[0].id, p_shop_id: 2, p_confirmed_crates: 1 }));
    await read(db.rpc("publish_invoice_lines", { p_items: drafts.map((d) => ({ invoice_line_id: d.id, markup_percent: d.markup_percent, final_retail_price_per_kg: d.final_retail_price_per_kg, is_promo: false })) }));

    const here = await look(ana, one);
    expect(here).not.toEqual(untouched);
    expect(await look(ana, two)).toEqual(here); // another instance that never heard of Ana
    expect(await look(luis, one)).toEqual(untouched);
    expect(await look(ana, one)).toEqual(here); // and back again
  });

  it("leave nothing for the next one when applying their changes breaks half-way", async () => {
    const shop = await open();
    const [ana, luis] = [new Browser(), new Browser()];
    const product = await orange(shop);
    const stock = async (browser: Browser) =>
      (await read<Snapshot>(browser.client(shop).rpc("inventory_snapshot"))).rows.find((row) => row.shop_id === 1 && row.product_id === product)!.remaining_grams;
    await waste(ana, shop, product, 1_000);
    await waste(ana, shop, product, 500);
    const untouched = await stock(luis); // the open copy is his: Ana's next request applies both again
    const { pg } = shop as unknown as { pg: PGlite };
    const query = pg.query.bind(pg);
    let applied = 0;
    vi.spyOn(pg, "query").mockImplementation((text, ...rest) => (text.includes("set_config('demo.now', $1") && ++applied === 2 ? Promise.reject(new Error("Postgres broke")) : query(text, ...rest)));
    const [hers, his] = await Promise.allSettled([stock(ana), stock(luis)]);
    expect(hers.status).toBe("rejected");
    expect(his).toEqual({ status: "fulfilled", value: untouched });
  });

  it("can send the same sale twice, and a refused change leaves no trace", async () => {
    const [shop, ana] = [await open(), new Browser()];
    const [first] = await read<{ id: string }[]>(ana.client(shop).from("products").select("id").limit(1));
    const sale = { p_shop_id: 1, p_payment_method: "card", p_items: [{ product_id: first.id, grams_sold: 500, price_per_kg: 2 }], p_sale_id: "33333333-3333-4333-8333-333333333333" };
    expect(await read(ana.client(shop).rpc("record_sale", sale))).toMatchObject({ duplicate: false });
    const cookie = ana.cookie;
    expect(await read(ana.client(shop).rpc("record_sale", sale))).toMatchObject({ duplicate: true });
    const { error } = await ana.client(shop).rpc("record_sale", { ...sale, p_sale_id: "44444444-4444-4444-8444-444444444444", p_items: [] });
    expect(error?.message).toBe("INVALID_PAYLOAD");
    expect(ana.cookie).toBe(cookie);
  });

  it("keep whatever the app can change: every function that writes is one of theirs", async () => {
    const shop = await open();
    const writing = await sql<{ name: string }>(shop, "select distinct p.proname as name from pg_proc p where p.pronamespace = 'public'::regnamespace and p.provolatile = 'v' and p.prorettype <> 'trigger'::regtype order by 1");
    // They write nothing a visitor should see again: sign-in, the scheduled messages, the bot. The two snapshots only lock.
    // till_seen is for a shop with two tablets: in the demo no tablet calls it.
    // Whoever looks at a drawer, or asks what a count would come to, leaves at most a line of its history; a name from before is no visitor's.
    const others = ["begin_pin_attempt", "cash_days", "claim_till_name", "claim_webhook_event", "finish_cron_run", "inventory_snapshot", "mark_pin_attempt_succeeded", "note_cash_preview", "till_seen", "till_snapshot", "try_start_cron_run"];
    expect(writing.map((f) => f.name)).toEqual([...VISITOR_RPCS, ...others].sort());
  });

  it("lose any other write at once", async () => {
    const [shop, ana] = [await open(), new Browser()];
    await read(ana.client(shop).from("products").update({ name: "Oops" }).eq("name", "Naranja").select("id"));
    expect(await read(ana.client(shop).from("products").select("id").eq("name", "Oops"))).toEqual([]);
    expect(ana.cookie).toBe("");
  });

  it("forget their oldest sales when the list is full, and nothing else, the same on every instance", async () => {
    const [one, two, ana] = [await open(), await open(), new Browser()];
    const db = ana.client(one);
    const products = await read<{ id: string }[]>(db.from("products").select("id").eq("is_active", true).eq("sold_by", "weight").order("name"));
    const given = plenty(await read<Snapshot>(db.rpc("inventory_snapshot")));
    const asked = await read<{ transfer: { id: string } }>(db.rpc("request_stock_transfer", { p_from_shop_id: 1, p_to_shop_id: 3, p_product_id: given, p_crates_requested: 1, p_requested_by: "Caja" }));
    const sales: string[] = [];
    // Big tickets, so that the list is full after a few dozen.
    for (let made = 0; made < 60; made++) {
      const id = crypto.randomUUID();
      const items = Array.from({ length: 12 }, (_, k) => ({ product_id: products[(made * 7 + k * 13) % products.length].id, grams_sold: 5 * (60 + ((made * 37 + k * 11) % 300)), price_per_kg: 1.45 + k / 10 }));
      await read(db.rpc("record_sale", { p_shop_id: 1 + (made % 3), p_payment_method: "cash", p_items: items, p_sale_id: id, p_sold_at: new Date(NOON - made * 1000).toISOString(), p_device_id: "till" }));
      sales.push(id);
    }
    // Asked before every sale, approved after some of them were forgotten: it is still the same request.
    await read(db.rpc("approve_stock_transfer", { transfer_id: asked.transfer.id }));

    const kept = async (shop: DemoShop) => (await read<{ id: string }[]>(ana.client(shop).from("sales").select("id").eq("device_id", "till"))).map((sale) => sale.id).sort();
    const left = await kept(one);
    expect(left.length).toBeGreaterThan(20);
    expect(left.length).toBeLessThan(60);
    expect(left).toEqual(sales.slice(-left.length).sort());
    expect(await kept(two)).toEqual(left);
    expect(await read(ana.client(two).from("stock_transfers").select("status").eq("id", asked.transfer.id))).toEqual([{ status: "approved" }]);
    expect(ana.cookie.length).toBeLessThanOrEqual(7_600);
  });

  it("lose one of two changes made at the same moment in two tabs, and nothing else", async () => {
    const [one, two] = [await open(), await open()];
    const product = await orange(one);
    const before = new Browser();
    await waste(before, one, product, 100);
    // Both tabs send the cookie as it was; the browser keeps the answer that arrives last.
    const [till, owner] = [new Browser(), new Browser()];
    till.cookie = owner.cookie = before.cookie;
    await Promise.all([waste(till, one, product, 200), waste(owner, two, product, 300)]);
    till.cookie = owner.cookie;
    for (const shop of [one, two]) {
      const wasted = await read<{ grams_delta: number }[]>(till.client(shop).from("inventory_ledger").select("grams_delta").eq("movement_type", "spoilage").gt("id", 1_000_000_000).order("id"));
      expect(wasted.map((w) => w.grams_delta)).toEqual([-100, -300]);
    }
  });

  it("see the truth on an open till when its last change is gone", async () => {
    let clock = NOON;
    const shop = await open(() => ++clock);
    const product = await orange(shop);
    const till = new Browser();
    // As the till does it: a snapshot every few seconds, and its own waste on top at once.
    const snapshot = async () => {
      const { rows, max_ledger_id } = await read<Snapshot>(till.client(shop).rpc("till_snapshot"));
      return { products: [], inventory: rows as InventoryRow[], max_ledger_id, transfers: [] };
    };
    const poll = async (screen: CatalogState) => catalogFromSnapshot(await snapshot(), screen.recentEvents);
    const grams = (state: CatalogState) => stockGrams(state.inventory, 1, product);
    const wasteOnScreen = async (state: CatalogState) => applyLedgerToCatalog(state, { id: await waste(till, shop, product, 200), shop_id: 1, product_id: product, grams_delta: -200 });

    const start = catalogFromSnapshot(await snapshot());
    // Lost to a tab that changed something without any stock in it.
    const [ownersTab, sameCookie] = [new Browser(), till.cookie];
    let screen = await wasteOnScreen(start);
    expect(grams(screen)).toBe(grams(start) - 200);
    ownersTab.cookie = sameCookie;
    await read(ownersTab.client(shop).rpc("set_shop_closed_weekdays", { p_shop_id: 1, p_weekdays: [0] }));
    till.cookie = ownersTab.cookie;
    screen = await poll(screen);
    expect(grams(screen)).toBe(grams(start));

    // Gone with "Empezar de nuevo", pressed in another tab.
    screen = await wasteOnScreen(screen);
    till.cookie = "";
    screen = await poll(screen);
    expect(grams(screen)).toBe(grams(start));

    // Still there: a snapshot that was on its way meanwhile must not bring the grams back.
    const onItsWay = await snapshot();
    screen = await wasteOnScreen(screen);
    screen = catalogFromSnapshot(onItsWay, screen.recentEvents);
    expect(grams(screen)).toBe(grams(start) - 200);
    screen = await poll(screen);
    expect(grams(screen)).toBe(grams(start) - 200);
  });

  it("switch features off for themselves only, and a change decided on an older view is refused", async () => {
    const [one, two, ana, luis] = [await open(), await open(), new Browser(), new Browser()];
    interface State {
      revision: number;
      overrides: FeatureOverride[];
    }
    const state = (browser: Browser, shop: DemoShop) => read<State>(browser.client(shop).rpc("feature_settings_snapshot", { p_history: 0 }));
    const change = (shop: DemoShop, expected: number, key: string, shop_id: number | null) =>
      ana.client(shop).rpc("set_feature_settings", { p_changes: [{ key, shop_id, enabled: false }], p_expected_revision: expected, p_changed_by: "owner" });

    const untouched = await state(ana, one);
    // Tienda 3 sells on its own scale; every tablet has the simulated one, and every drawer is counted.
    const start = ["till", "scale_simulator", "cash_count"].flatMap((key) => [1, 2, 3].map((shop_id) => ({ key, shop_id, enabled: key !== "till" || shop_id !== 3, baseline: true })));
    expect([...untouched.overrides].sort(byKey)).toEqual(start.sort(byKey));
    const first = await read<State>(change(one, untouched.revision, "waste", 1));
    const second = await read<State>(change(two, first.revision, "offers", null)); // the same number on an instance that replays the first
    expect(isOn(second.overrides, "waste", 1)).toBe(false);
    expect(await state(ana, one)).toMatchObject(second);
    expect((await change(one, first.revision, "transfers", 2)).error?.message).toBe("SETTINGS_CONFLICT");
    expect(await state(luis, one)).toEqual(untouched);
  });

  it("get no more invented tickets in a shop while its till is switched off", async () => {
    let clock = NOON;
    const [one, two] = [await open(() => clock), await open(() => clock)];
    const [ana, luis] = [new Browser(), new Browser()];
    const later = (minutes: number) => (clock = NOON + minutes * 60_000);
    /** Tickets of each shop between two minutes after noon. */
    const tickets = async (browser: Browser, shop: DemoShop, from: number, to: number) => {
      const count = async (id: number) =>
        (await browser.client(shop).from("sales").select("id", { count: "exact", head: true }).eq("shop_id", id).gt("created_at", new Date(NOON + from * 60_000).toISOString()).lte("created_at", new Date(NOON + to * 60_000).toISOString())).count!;
      return { 1: await count(1), 2: await count(2), 3: await count(3) };
    };
    const switchTill = async (shop: DemoShop, enabled: boolean | null) => {
      const { revision } = await read<{ revision: number }>(ana.client(shop).rpc("feature_settings_snapshot", { p_history: 0 }));
      await read(ana.client(shop).rpc("set_feature_settings", { p_changes: [{ key: "till", shop_id: 2, enabled }], p_expected_revision: revision, p_changed_by: "owner" }));
    };

    await switchTill(one, false);
    later(40);
    const hers = await tickets(ana, one, 0, 40);
    const his = await tickets(luis, one, 0, 40);
    expect(his[2]).toBeGreaterThan(3);
    expect(his[3]).toBe(0); // Tienda 3 sells on its own scale
    expect(hers).toEqual({ ...his, 2: 0 });
    expect(await tickets(ana, one, -60, 0)).toEqual(await tickets(luis, one, -60, 0)); // what was sold before stays
    // The goods those customers would have taken are still there, in every shop's books.
    const stock = async (browser: Browser) => (await read<Snapshot>(browser.client(two).rpc("inventory_snapshot"))).rows.filter((r) => r.shop_id === 2).reduce((sum, r) => sum + (r.remaining_grams ?? 0), 0);
    expect(await stock(luis)).toBeLessThan(await stock(ana));
    // Her copy is the one open now: the stock kept beside her ledger is what its rows add up to.
    expect(await sql(two, "select * from private.stock_levels_check()")).toEqual([]);

    // A sale her tablet kept while it was offline still counts, and the customers come back with the till.
    const [product] = await read<{ id: string }[]>(ana.client(two).from("products").select("id").eq("is_active", true).eq("sold_by", "weight").limit(1));
    await read(ana.client(two).rpc("record_sale", { p_shop_id: 2, p_payment_method: "cash", p_sale_id: crypto.randomUUID(), p_items: [{ product_id: product.id, grams_sold: 500, price_per_kg: 2 }] }));
    await switchTill(two, null);
    later(80);
    expect((await tickets(ana, one, 0, 41))[2]).toBe(1);
    expect((await tickets(ana, one, 41, 80))[2]).toBe((await tickets(luis, one, 41, 80))[2]);
  });
});

const byKey = (a: FeatureOverride, b: FeatureOverride) => a.key.localeCompare(b.key) || (a.shop_id ?? 0) - (b.shop_id ?? 0);
