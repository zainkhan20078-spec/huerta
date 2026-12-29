import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hiddenReason, hiddenShortage, historyLines } from "@/lib/closing/drawer-history";
import { CashDaysSchema, CashResultSchema, type CashDay } from "@/lib/closing/types";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, migrationFiles, readSql, recordSale, rows, setNow, setOpeningDays, setTills, value } from "./helpers";

/** Migration 20270104000000 (decision 98): what a drawer once came to stays, for the owner alone. The attacker's ways to make "Faltan" go. */
const DAY = "2026-12-29";
const BEFORE = addDays(DAY, -1);
let db: PGlite;
let apple: string;
const at = async (time: string, d = DAY) => new Date(await madridInstant(db, d, time)).toISOString();
const clock = async (time: string, d = DAY) => setNow(db, await at(time, d));
const now = async () => new Date(await value<string>(db, "now()::text")).toISOString();
/** A request is a transaction: what is put off to its end happens here. */
const end = () => db.exec("set constraints all immediate; set constraints all deferred");

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await setNow(db, await at("08:00", addDays(DAY, -20)));
  await setTills(db, [1, 2]);
  await setOpeningDays(db, 1, EVERY_DAY, addDays(DAY, -60));
  apple = await createProduct(db, { name: "Manzana" });
});
afterAll(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

const seen = async (device: string, days: string[] = [], as_of?: string) => {
  await db.query("select public.till_seen(1::smallint, $1, $2::timestamptz, $3::date[], 'sid')", [device, as_of ?? (await now()), days]);
  await end();
};
const sell = async (eur: number, time: string, device: string, d = DAY) => {
  await recordSale(db, { shopId: 1, deviceId: device, soldAt: await at(time, d), payment: "cash", items: [{ product_id: apple, grams_sold: 1000, price_per_kg: eur }] });
  await end();
};
const send = async (kind: string, payload: object, o: { actor?: string; day?: string; id?: string; device?: string } = {}) => {
  const id = o.id ?? crypto.randomUUID();
  await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ event_id: id, kind, shop_id: 1, day: o.day ?? DAY, occurred_at: await now(), sent_at: await now(), unsent_sales: 0, device_id: o.device ?? "A", actor: o.actor ?? "staff", payload })]);
  await end();
  return id;
};
const figures = async (more: object = {}) => ({ opening_float: 100, card_total: 0, bizum_total: null, bizum_by_tickets: true, float_left: 100, counted: 100, counted_at: await now(), ...more });
const count = async (more: object = {}, o: Parameters<typeof send>[2] = {}) => send("cash_count", await figures(more), o);
const evening = async (d = DAY): Promise<CashDay> => CashDaysSchema.parse(await value(db, "public.cash_days(1::smallint, $1::date, $1::date)", [d]))[0];
const lines = async (d = DAY) => historyLines((await evening(d)).history, d).map(plain);
const plain = (text: string | null) => (text ?? "").replace(/\u00a0/g, " ");
const FIRST = "A las 21:00 faltaban 50,00 €.";

/** B sold yesterday and is silent since; A sold 50 today, and of the 150 there are 100. The owner says that B was not used. */
const short = async () => {
  await clock("12:00", BEFORE);
  await sell(50, "11:00", "B", BEFORE);
  await seen("B");
  await clock("12:00");
  await sell(50, "11:00", "A");
  await seen("A");
  await clock("21:00");
  await seen("A");
  const id = await count();
  await value(db, "public.answer_silent_tablet($1::uuid, 'unused')", [id]);
  await end();
  await clock("22:05");
  return id;
};

describe("the ways to make a shortage go", () => {
  it("the silent tablet switched on and off, and the money counted again", async () => {
    await short();
    await seen("B");
    await clock("22:10");
    await count();
    expect(await lines()).toEqual([FIRST, "A las 22:10 se contó otra vez: no se podía comprobar (la otra tablet no contesta)."]);
    const { history } = await evening();
    expect(hiddenShortage(history)?.cents).toBe(-5_000);
    expect(plain(hiddenReason(history, DAY))).toBe("A las 21:00 faltaban 50,00 €. Después, se contó otra vez. Ahora no se puede comprobar.");
  });

  it("a phone that sells a cent, before a new count", async () => {
    await short();
    await sell(0.01, "22:05", "phone");
    await seen("phone");
    await clock("22:10");
    await count();
    expect((await lines()).slice(0, 2)).toEqual([FIRST, "A las 22:10 se contó otra vez: no se podía comprobar (la otra tablet no contesta)."]);
  });

  it("the card's total «No lo sé», or another figure", async () => {
    const id = await short();
    await count({ corrects: id, card_total: null });
    expect(await lines()).toEqual([FIRST, "A las 22:05 se cambió la tarjeta: no se podía comprobar (falta la tarjeta)."]);
    await clock("22:07");
    await count({ corrects: id, counted: 150 });
    expect((await lines()).at(-1)).toMatch(/^A las 22:07 se cambió lo contado: cuadraba\.$/);
    expect(hiddenShortage((await evening()).history)?.cents).toBe(-5_000);
  });

  it("a made-up tablet that says it has something unsent, or sold before the count", async () => {
    await short();
    await seen("nobody", [DAY]);
    await clock("22:06");
    await seen("nobody");
    expect(await lines()).toEqual([FIRST, "A las 22:05 una tablet dijo que tenía algo sin enviar: no se podía comprobar (una tablet tiene algo sin enviar).", "A las 22:06 una tablet se encendió y no tenía nada sin enviar: faltaban 50,00 €."]);
    // Back at the same amount nothing is hidden.
    expect(hiddenShortage((await evening()).history)).toBeNull();
    await seen("ghost", [], await at("20:30"));
    await sell(0.01, "20:00", "ghost");
    expect((await lines()).at(-1)).toBe("A las 22:06 llegó una venta de 0,01 €: no se podía comprobar (la otra tablet no contesta).");
  });

  it("money noted as paid out, taken back again, and a surplus", async () => {
    await short();
    const paid = await send("cash_movement", { direction: "out", reason: "supplier", amount: 60 });
    await clock("22:08");
    await send("cash_movement", { cancels: paid });
    expect(await lines()).toEqual([FIRST, "A las 22:05 se apuntó un pago de 60,00 €: sobraban 10,00 €.", "A las 22:08 se quitó un pago o una entrada de dinero: faltaban 50,00 €."]);
  });

  it("retyped before it is saved: what the shop was shown is there, and nobody is asked about it", async () => {
    await clock("12:00");
    await sell(50, "11:00", "A");
    await clock("20:58");
    await seen("A");
    const preview = async (counted: number) => {
      const event = { event_id: crypto.randomUUID(), shop_id: 1, day: DAY, occurred_at: await now(), sent_at: await now(), device_id: "A", actor: "staff", payload: await figures({ counted }) };
      const answer = await value(db, "public.note_cash_preview($1::jsonb)", [JSON.stringify(event)]);
      expect(answer).toEqual(await value(db, "public.preview_cash_count($1::jsonb)", [JSON.stringify(event)]));
      return CashResultSchema.parse(answer).status;
    };
    // The screen asks every five seconds.
    expect([await preview(100), await preview(100), await preview(150)]).toEqual(["short", "short", "ok"]);
    await clock("21:00");
    await count({ counted: 150 });
    expect(await lines()).toEqual(["A las 20:58, antes de guardar, faltaban 50,00 €."]);
    expect(hiddenShortage((await evening()).history)).toBeNull();
  });

  it("saved as it was shown, it is said once", async () => {
    await clock("12:00");
    await sell(50, "11:00", "A");
    await clock("21:00");
    await seen("A");
    await value(db, "public.note_cash_preview($1::jsonb)", [JSON.stringify({ event_id: crypto.randomUUID(), shop_id: 1, day: DAY, occurred_at: await now(), sent_at: await now(), actor: "staff", payload: await figures() })]);
    await count();
    expect(await lines()).toEqual([FIRST]);
  });
});

it("what the owner changes himself is written, and he is not asked about it", async () => {
  const id = await short();
  await value(db, "public.answer_silent_tablet($1::uuid, 'used')", [id]);
  await end();
  await clock("22:20");
  await value(db, "public.void_cash_count($1::uuid)", [id]);
  await end();
  expect(await lines()).toEqual([FIRST, "A las 22:05 dijiste que la otra tablet sí se había usado: no se podía comprobar (la otra tablet no contesta).", "A las 22:20 anulaste el recuento: quedó sin contar."]);
  expect(hiddenShortage((await evening()).history)).toBeNull();
});

it("the change that was left is put right: the next evening's verdict changes, and says which day it was", async () => {
  await clock("12:00", BEFORE);
  await sell(50, "11:00", "A", BEFORE);
  await clock("21:00", BEFORE);
  await seen("A");
  const first = await count({ counted: 150 }, { day: BEFORE });
  const counted_at = await now();
  await clock("12:00");
  await sell(50, "11:00", "A");
  await clock("21:00");
  await seen("A");
  await count({ opening_float: null, opening_filled: true, counted: 100 });
  await clock("21:30");
  await count({ counted: 150, float_left: 50, counted_at, corrects: first }, { day: BEFORE });
  expect(await lines()).toEqual([FIRST, "A las 21:30 se cambió el cambio que se deja del lunes 28: cuadraba."]);
});

it("polls, repeated entries and looking add no row; an evening that was never short has none", async () => {
  const id = await short();
  for (let i = 0; i < 5; i += 1) {
    await clock(`22:1${i}`);
    await seen("A");
    await evening();
  }
  const payload = (await rows<{ payload: object }>(db, "select payload from public.till_events where event_id = $1", [id]))[0].payload;
  await send("cash_count", payload, { id });
  expect(await value(db, "(select count(*)::int from public.cash_verdicts)")).toBe(1);
  expect((await evening(BEFORE)).history).toEqual([]);
});

it("no answer to a tablet has a word of it, and nobody reads the rows or changes them", async () => {
  const id = await short();
  await count({ corrects: id, card_total: null });
  const answers = [
    await value(db, "public.till_snapshot(1::smallint)"),
    await value(db, "public.closing_info(1::smallint, $1::date)", [DAY]),
    await value(db, "(select jsonb_agg(e.result) from public.till_events e)"),
  ];
  expect(JSON.stringify(answers)).not.toMatch(/history|verdict/);
  const may = await rows<{ role: string }>(db, "select r.role from (values ('anon'), ('authenticated'), ('service_role')) r (role), (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) w (what) where has_table_privilege(r.role, 'public.cash_verdicts', w.what)");
  expect(may).toEqual([]);
});

it("a fault in it never stops a sale or an entry, and the owner's look writes what is missing", async () => {
  const id = await short();
  await db.exec("alter table public.cash_verdicts add constraint broken check (cause in ('count', 'owner_answer', 'other'))");
  await count({ corrects: id, card_total: null });
  expect((await evening()).history.at(-1)).toMatchObject({ status: "unknown", cause: "other" });
});

it("the evenings from before it begin with what stands, as of when they were counted; once", async () => {
  await short();
  await db.exec("delete from public.cash_verdicts");
  const file = readSql(migrationFiles().find((f) => f.includes("20270104000000"))!);
  await clock("09:00", addDays(DAY, 1));
  for (let i = 0; i < 2; i += 1) await db.exec(file);
  expect(await lines()).toEqual([FIRST]);
});
