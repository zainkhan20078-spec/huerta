/**
 * The days the build makes ready (scripts/lib/demo-images.mjs): a shop opened from one is the shop
 * built from the catalogue, row for row, and a day without one is built from the catalogue.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DemoShop } from "@/lib/public-demo/engine";
import { packImage } from "@/lib/public-demo/image-codec.mjs";
import { imageFor } from "@/lib/public-demo/images";
import { madridTime } from "@/lib/public-demo/trade";
import { buildShop } from "../../scripts/build-public-demo.mjs";
import { closeAll, SECRET, sql } from "./harness";

/** A Saturday, and the Monday that begins February. */
const DAYS = ["2027-01-23", "2027-02-01"];
/** What two builds of one shop differ in as well: the wall clock, and ids drawn by chance. */
const BY_CHANCE: Record<string, string> = { "public.products": "array['created_at','updated_at']", "public.scale_codes": "array['linked_at']", "public.scale_reports": "array['id']" };

const folder = mkdtempSync(path.join(tmpdir(), "demo-days-"));
let catalogue: Uint8Array<ArrayBuffer>;
const opened: DemoShop[] = [];

beforeAll(async () => {
  catalogue = new Uint8Array((await buildShop()).folder);
  for (const day of DAYS) writeFileSync(path.join(folder, `${day}.zst`), packImage(await DemoShop.image(catalogue, day), catalogue));
  writeFileSync(path.join(folder, "index.json"), JSON.stringify({ closed: ["2027-01-29"], days: DAYS }));
}, 120_000);

afterAll(async () => {
  await Promise.all(opened.map((shop) => shop.close()));
  await closeAll();
  rmSync(folder, { recursive: true, force: true });
});

async function rows(shop: DemoShop): Promise<Record<string, string[]>> {
  const all: Record<string, string[]> = {};
  const tables = await sql<{ t: string }>(shop, "select schemaname || '.' || tablename as t from pg_tables where schemaname in ('public', 'private', 'demo') order by 1");
  for (const { t } of tables) all[t] = (await sql<{ r: string }>(shop, `select (to_jsonb(x) - ${BY_CHANCE[t] ?? "'{}'::text[]"})::text as r from ${t} x`)).map((row) => row.r).sort();
  all.sequences = (await sql<{ r: string }>(shop, "select sequencename || '=' || coalesce(last_value, 0) as r from pg_sequences order by 1")).map((row) => row.r);
  return all;
}

describe("a shop opened from a day the build made ready", () => {
  // At noon of the day itself, and the next morning before the shops open, when its evening is written.
  it.each([
    ["2027-01-23", "2027-01-23", 12],
    ["2027-01-23", "2027-01-24", 7],
    ["2027-02-01", "2027-02-01", 23],
  ])("is the shop built from the catalogue, row for row: %s, on %s at %i:00", async (day, date, hour) => {
    const now = () => madridTime(date, hour * 60);
    const image = imageFor(now(), catalogue, folder);
    expect(image?.day).toBe(day);
    const whole = await DemoShop.open(catalogue, SECRET, now);
    const ready = await DemoShop.open(image!.data, SECRET, now, undefined, true);
    opened.push(whole, ready);
    expect(ready.day).toBe(whole.day);
    expect(await rows(ready)).toEqual(await rows(whole));
  }, 120_000);

  it("is not there for a day after the last one, or when its file cannot be read", () => {
    expect(imageFor(madridTime("2027-02-02", 12 * 60), catalogue, folder)).toBeNull();
    expect(imageFor(madridTime("2027-02-01", 12 * 60), catalogue.slice(0, 1_000), folder)).toBeNull();
    expect(imageFor(madridTime("2027-02-01", 12 * 60), catalogue, path.join(folder, "none"))).toBeNull();
  });
});
