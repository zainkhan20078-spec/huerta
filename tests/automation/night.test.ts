import { describe, expect, it } from "vitest";
import { formatNightlyReport } from "@/lib/reports/nightly-format";
import { buildNightlyReport } from "@/lib/reports/nightly-report";
import type { Night } from "@/lib/reports/night";
import { lateClosingText, morningLines, nightHead } from "@/lib/reports/night-format";
import { nightSend } from "@/lib/reports/night-send";
import { daysToTell, toldIn, type RunRow } from "@/lib/reports/told";
import { toldOf } from "@/lib/reports/night";
import vercel from "../../vercel.json";
import { madridParts } from "@/lib/time";
import { at, DAY } from "../closing/world";
import { ALL, night, NightWorld, NOTHING } from "./support/night";

const plain = { locale: "es", style: "plain" } as const;
const clean = (text: string) => text.replace(/\u00a0/g, " ");
const head = (n: Night) => clean(nightHead(n, plain).join("\n\n"));

describe("the first lines", () => {
  it("every shop with its money and its drawer, the sum, what to look at", () => {
    const n = night({ 1: { waste: 1240 }, 2: { counted: 0 }, 3: { waste: 3000 } });
    expect(head(n)).toBe(
      [
        "Tienda 1    812,40 €  el dinero cuadra, −0,35\nTienda 2    745,10 €  sobran 2,10 €\nTienda 3    592,40 €  faltan 7,40 €\nTotal     2.149,90 €",
        "Tienda 3: sin datos de ventas por producto.",
        "Para mirar\nMerma: Tienda 1, 1,240 kg. Tienda 3, 3,000 kg.\nFalta en Tienda 2: contar qué queda.\nFalta en Tienda 3: contar qué queda.",
      ].join("\n\n"),
    );
  });

  it("a shop that did not close is named, its money is s/d and the sum says whose it is: never a zero", () => {
    const text = head(night({ 3: NOTHING }));
    expect(text).toContain("Tienda 3            s/d  sin cerrar\nTotal 1 y 2  1.557,50 €");
    expect(text).toContain("Falta en Tienda 3: contar qué queda, el total de la balanza y contar el dinero.");
    for (const n of [night({ 3: NOTHING }), night({ 1: NOTHING, 2: NOTHING, 3: NOTHING }), night({ 2: { ...NOTHING, day: { state: "not_yet", revenue: 0, tickets: 0 } } })]) expect(head(n)).not.toMatch(/(^|\D)0,00/);
    // A total that stands on another day, or cannot be worked out.
    expect(head(night({ 3: { day: { revenue: null, covers_to: "2026-12-29" } } }))).toContain("s/d");
  });

  it("the drawer in the words of the shop; nothing where it is not counted; a shop that was shut", () => {
    expect(head(night({ 1: { bizum: false }, 2: { drawer: null } }))).toMatch(/Tienda 1 .*falta el Bizum\nTienda 2 .*sin contar/);
    const off = head(night({}, { on: (key) => key === "close_shop" || key === "scale_sales" }));
    expect(off.split("\n")[0]).toBe("Tienda 1    812,40 €");
    expect(off).not.toContain("cuadra");
    const shut = night({ 2: { ...NOTHING, day: { state: "closed", revenue: null }, closing: { ...NOTHING.closing, state: "closed" } } });
    expect(head(shut)).toMatch(/Tienda 2 +cerrada\n/);
    expect(head(shut)).toContain("Total     1.404,80 €");
    expect([shut.shops[1].expected, head(shut).includes("Falta en Tienda 2")]).toEqual([false, false]);
  });

  it("odd waste is named until somebody confirms it", () => {
    const w = (more: object) => night({ 2: { waste: 40_000, closing: { waste: [{ event_id: "x", product_id: "p", grams: 40_000, units: null, at: at("20:00"), entry: "typed", voided_at: null, doubtful: true, ...more }] } } });
    expect(head(w({ asked: false }))).toContain("Tienda 2, Tomate Daniela: 40,000 kg de merma, sin confirmar. Se puede anular en Cierre.");
    expect(head(w({ asked: true }))).not.toContain("sin confirmar");
  });

  it("nothing anywhere and nobody has said when the shops open: one line instead of three alarms", () => {
    const unset = { ...NOTHING, day: { ...NOTHING.day, opening: "unset" as const } };
    const n = night({ 1: unset, 2: unset, 3: unset });
    const report = { ...buildNightlyReport({ date: DAY, shops: ([1, 2, 3] as const).map((id) => ({ id, name: `Tienda ${id}` })), sales: [], inventory: [], daily: [], spoilage: [], priceMismatches: [] }), night: n };
    expect(formatNightlyReport(report, plain)).toBe("Cierre 28/12/2026\n\nHoy ninguna tienda ha apuntado nada. Si los lunes cerráis, dilo en Funciones, «Días de cierre semanal».");
    expect(head(night({ 1: unset, 2: unset, 3: {} }))).toContain("Tienda 1");
  });

  it("the short message of a shop that closes after it", () => {
    expect(clean(lateClosingText(night({ 3: { closedAt: at("22:41"), waste: 3000 } }), 3, plain))).toBe("Tienda 3 ha cerrado a las 22:41.\nVentas 592,40 €, faltan 7,40 €.\nMerma 3,000 kg. Contados 6 de 8.");
    expect(clean(lateClosingText(night({ 3: { ...NOTHING, closedAt: at("22:41") } }), 3, plain))).toBe("Tienda 3 ha cerrado a las 22:41.\nSin datos de ventas, sin contar.\nContados 0 de 8.");
  });
});

describe("when it goes", () => {
  /** Hours at which the shops close, null = never. Runs the clock and every closing in order; what went out, and when. */
  const play = async (closings: (string | null)[], extra: { late?: string[]; owner?: boolean } = {}) => {
    let now = "00:00";
    const closed = (i: number) => closings[i] !== null && (closings[i] as string) <= now;
    const shops = () => Object.fromEntries([1, 2, 3].map((id, i) => [id, { closedAt: closed(i) ? at(closings[i] as string) : null, actor: extra.owner ? "owner" : "staff" }]));
    const w = new NightWorld(() => night(shops()));
    const events = [...closings.flatMap((t, i) => (t ? [{ t, by: i + 1 as number | "clock" }] : [])), ...(extra.late ?? []).map((t) => ({ t, by: 3 as const })), { t: "21:30", by: "clock" as const }, { t: "22:30", by: "clock" as const }].sort((a, b) => a.t.localeCompare(b.t));
    const out: string[] = [];
    for (const { t, by } of events) {
      now = t;
      w.time = at(t);
      const before = w.sent.length;
      await nightSend(DAY, by, w.deps);
      out.push(...w.sent.slice(before).map((text) => `${t} ${text}`));
    }
    return { out, w };
  };

  it("with the last shop, at the earliest at 21:30 and at the latest at 22:30", async () => {
    expect((await play(["21:25", "21:35", "21:50"])).out).toEqual(["21:50 night 123"]);
    expect((await play(["20:50", "21:00", "21:05"])).out).toEqual(["21:30 night 123"]);
    const { out, w } = await play(["21:04", "21:11", null]);
    expect(out).toEqual(["22:30 night 12-"]);
    expect(w.runs.get("nightly-report")).toMatchObject({ status: "ok", details: { held: [1, 2], told: { 1: { open: false }, 3: { open: true } } } });
    // At 21:30 it was waiting, and claimed nothing.
    const waiting = new NightWorld(() => night({ 3: NOTHING }));
    expect(await nightSend(DAY, "clock", waiting.deps)).toEqual({ sent: false, skipped: "WAITING" });
    expect(waiting.runs.size).toBe(0);
  });

  it("a shop after it gets one short message, however often the tablet sends it again; the owner none about himself", async () => {
    expect((await play(["21:04", "21:11", "22:41"], { late: ["22:42", "22:43", "22:50"] })).out).toEqual(["22:30 night 12-", "22:41 Tienda 3 ha cerrado a las 22:41."]);
    expect((await play(["21:04", "21:11", "22:41"], { owner: true })).out).toEqual(["22:30 night 12-"]);
  });

  it("after midnight, before 21:30 and about another day nothing goes: 04:30 tells it", async () => {
    const w = new NightWorld(() => night());
    for (const [time, day] of [[at("00:20", "2026-12-29"), DAY], [at("21:29"), DAY], [at("08:05", "2026-12-28"), "2026-12-26"], [at("21:40"), "2026-12-26"]]) {
      w.time = time;
      expect(await nightSend(day, 3, w.deps)).toEqual({ sent: false, skipped: "OUTSIDE_WINDOW" });
    }
    expect(w.runs.size).toBe(0);
  });

  it("where no shop closes with the tablet: at 21:30, as released, and nothing of a closing is kept", async () => {
    const w = new NightWorld(() => night({ 1: { closedAt: null }, 2: { closedAt: null }, 3: { closedAt: null } }, { on: (key) => key !== "close_shop" && ALL.includes(key) }));
    expect(await nightSend(DAY, "clock", w.deps)).toMatchObject({ sent: true });
    expect(toldIn(w.runs.get("nightly-report")?.details)).toBeNull();
    expect(await nightSend(DAY, "clock", w.deps)).toEqual({ sent: false, skipped: "ALREADY_RAN" });
  });

  it("one that could not be sent goes with the next that comes", async () => {
    const w = new NightWorld(() => night());
    w.fails = 1;
    w.time = at("21:50");
    expect(await nightSend(DAY, 3, w.deps)).toMatchObject({ sent: false });
    expect(w.runs.get("nightly-report")?.status).toBe("error");
    w.time = at("22:30");
    expect(await nightSend(DAY, "clock", w.deps)).toMatchObject({ sent: true });
    expect(w.sent).toEqual(["night 123"]);
  });

  it("the clock is right in winter and in summer", () => {
    const hours = (date: string) => vercel.crons.filter((c) => c.path.endsWith("nightly-report")).map((c) => c.schedule.split(" ")).map(([m, h]) => madridParts(new Date(`${date}T${h}:${m}:00Z`))).map(({ hour, minute }) => `${hour}:${minute}`);
    expect(hours("2026-12-28")).toEqual(["20:30", "21:30", "22:30"]);
    expect(hours("2026-07-28")).toEqual(["21:30", "22:30", "23:30"]);
  });

  it("in summer the third call of the clock tells nothing twice", async () => {
    const w = new NightWorld(() => night({}, { date: "2026-07-28" }));
    for (const utc of ["19:30", "20:30", "21:30"]) {
      w.time = `2026-07-28T${utc}:00Z`;
      await nightSend("2026-07-28", "clock", w.deps);
    }
    expect(w.sent).toEqual(["night 123"]);
  });
});

describe("what 04:30 adds", () => {
  const TODAY = "2026-12-29";
  const row = (job_name: string, run_date: string, details: unknown, status = "ok"): RunRow => ({ job_name, run_date, status, details });
  const said = (rows: RunRow[], nights: Record<string, Night>, today = TODAY, yesterday = DAY) => {
    const m = morningLines(daysToTell(rows, today).flatMap(({ day, told }) => (nights[day] ? [{ night: nights[day], told }] : [])), yesterday, "es");
    return { lines: m.lines.map(clean), told: m.told };
  };

  it("nothing changed: no line. A correction: that shop, once, and not again the next morning", () => {
    const night1 = row("nightly-report", DAY, { told: toldOf(night()) });
    expect(said([night1], { [DAY]: night() }).lines).toEqual([]);
    const later = night({ 2: { day: { revenue: 752.1 }, drawer: -490 } });
    const first = said([night1], { [DAY]: later });
    expect(first.lines).toEqual(["Tienda 2, ahora: 752,10 €, faltan 4,90 €."]);
    const morning = row("morning-forecast", TODAY, { told: first.told });
    expect(said([night1, morning], { [DAY]: later }, "2026-12-30", TODAY).lines).toEqual([]);
    // Unless that morning's message was not sent.
    expect(said([night1, { ...morning, status: "error" }], { [DAY]: later }, "2026-12-30", TODAY).lines).toEqual(["Tienda 2, lunes 28: 752,10 €, faltan 4,90 €."]);
    // Put right once more after it was told.
    expect(said([night1, morning], { [DAY]: night({ 2: { day: { revenue: 750 }, drawer: -490 } }) }, "2026-12-30", TODAY).lines).toEqual(["Tienda 2, lunes 28: 750,00 €, faltan 4,90 €."]);
  });

  it("a shop that closed after midnight, or on a later day; one the short message has told is not told again", () => {
    const open = night({ 3: NOTHING });
    const night1 = row("nightly-report", DAY, { told: toldOf(open) });
    expect(said([night1], { [DAY]: open }).lines).toEqual([]);
    expect(said([night1], { [DAY]: night() }).lines).toEqual(["Tienda 3: 592,40 €, faltan 7,40 €."]);
    expect(said([night1], { [DAY]: night() }, "2026-12-31", "2026-12-30").lines).toEqual(["Tienda 3, lunes 28: 592,40 €, faltan 7,40 €."]);
    expect(said([night1, row("late-closing:3", DAY, { told: { 3: toldOf(night())[3] } })], { [DAY]: night() }).lines).toEqual([]);
    expect(said([row("nightly-report", DAY, { told: toldOf(night({ 3: { closedAt: null } })) })], { [DAY]: night() }).lines).toEqual(["Tienda 3: ya ha cerrado."]);
  });

  it("a night whose message failed is told whole, with the shop that did not close", () => {
    expect(said([row("nightly-report", DAY, { error: "SEND_FAILED", told: toldOf(night()) }, "error")], { [DAY]: night({ 3: NOTHING }) }).lines).toEqual([
      "Tienda 1: 812,40 €, el dinero cuadra, −0,35.", "Tienda 2: 745,10 €, sobran 2,10 €.", "Tienda 3: sin cerrar, sin datos de ventas.",
    ]);
  });

  it("the first morning after the update says nothing old: neither the released message's day nor the week before", () => {
    const released = ["2026-12-28", "2026-12-26", "2026-12-24"].map((d) => row("nightly-report", d, { products: 119, revenue: 2149.9 }));
    expect(daysToTell(released, TODAY)).toEqual([]);
    // Nor a night nobody tried to tell: a new installation, or the message switched off.
    expect(daysToTell([], TODAY)).toEqual([]);
    expect(daysToTell([row("nightly-report", DAY, null, "running")], TODAY)).toEqual([{ day: DAY, told: {} }]);
    expect(daysToTell([row("nightly-report", "2026-12-27", null, "error")], TODAY)).toEqual([]);
  });

  it("a shortage that is gone since is said once: with the message, or the next morning if it went after it (decision 98)", () => {
    const was = (cents: number, more: object = {}) => ({ at: at("21:00"), status: "short" as const, difference: cents / 100, missing: [], previous_day: null, preview: false, cause: "count", detail: {}, by_owner: false, ...more });
    const history = [was(-5_000), was(0, { at: at("21:20"), status: "unknown", difference: null, cause: "correction" })];
    const hidden = night({ 2: { bizum: false, history } });
    expect(head(hidden)).toContain("Para mirar\nTienda 2: a las 21:00 faltaban 50,00 €, y ahora no sale. Está en Cierre.");
    expect(nightHead(hidden, { locale: "en", style: "plain" }).join("\n")).toContain("short at 21:00, and it no longer shows. See Cierre.");
    const night1 = row("nightly-report", DAY, JSON.parse(JSON.stringify({ told: toldOf(hidden) })));
    expect(said([night1], { [DAY]: hidden }).lines).toEqual([]);
    // It stood when the message went.
    const stood = row("nightly-report", DAY, { told: toldOf(night({ 2: { drawer: -5_000, history: history.slice(0, 1) } })) });
    const first = said([stood], { [DAY]: hidden });
    expect(first.lines).toEqual(["Tienda 2, ahora: 745,10 €, falta el Bizum. A las 21:00 faltaban 50,00 €, y ahora no sale. Está en Cierre."]);
    expect(said([stood, row("morning-forecast", TODAY, { told: first.told })], { [DAY]: hidden }, "2026-12-30", TODAY).lines).toEqual([]);
    expect(clean(lateClosingText(night({ 2: { bizum: false, history } }), 2, plain))).toContain("A las 21:00 faltaban 50,00 €, y ahora no sale. Está en Cierre.");
    // Still there, his own doing, or only shown before saving: nothing.
    for (const h of [history.slice(0, 1), [history[0], { ...history[1], by_owner: true }], [{ ...history[0], preview: true }]]) expect(head(night({ 2: { history: h } }))).not.toContain("faltaban");
  });

  it("looks back seven days and no further", () => {
    const told = { told: toldOf(night()) };
    const rows = ["2026-12-28", "2026-12-22", "2026-12-21"].map((d) => row("nightly-report", d, told));
    expect(daysToTell(rows, TODAY).map((d) => d.day)).toEqual(["2026-12-28", "2026-12-22"]);
  });
});
