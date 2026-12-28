import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeFeatureSwitches, restoreFeatureDefaults } from "@/app/admin/ajustes/actions";
import { GET as getInventory } from "@/app/api/pos/inventory/route";
import { POST as postSpoilage } from "@/app/api/pos/spoilage/route";
import { FEATURE_KEYS, FEATURES } from "@/lib/features/registry";
import { isOn, scopesOf, switchValue, type FeatureChange } from "@/lib/features/resolve";
import { loadFeatureMenu, loadFeatureOverrides } from "@/lib/features/server";
import { PosInventoryResponseSchema } from "@/lib/pos/schemas";
import { VISITOR_SWITCHES_COOKIE } from "@/lib/public-demo/visitor-switches";
import { asOwner, cookieJar, requestHeaders, resetRequest } from "../support/session";
import { clientFor, count, loadedDemo, markedProject, scalar } from "./harness";

/** "Funciones" in the public demo: a visitor changes what they see themselves, and never turns off a till that sells. */

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", async (original) => ({
  ...(await original<typeof import("@/lib/supabase/server")>()),
  getServiceClient: () => h.client,
}));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let pg: PGlite;
const use = (db: PGlite) => {
  pg = db;
  h.client = clientFor(db);
};

type Browser = Array<[string, { value: string }]>;
/** Another visitor (or the same one again, with the cookies they had). */
async function visitor(browser: Browser = []): Promise<void> {
  resetRequest();
  requestHeaders.set("x-forwarded-for", "198.51.100.9");
  await asOwner();
  for (const [name, cookie] of browser) cookieJar.set(name, cookie);
}
const myBrowser = (): Browser => [...cookieJar.entries()];

async function change(...changes: FeatureChange[]) {
  return changeFeatureSwitches({ expected_revision: (await loadFeatureMenu(0)).revision, changes });
}
const tills = async () => {
  const seen = await loadFeatureOverrides();
  return ([1, 2, 3] as const).map((shop) => isOn(seen, "till", shop));
};
const waste = async () => {
  const product_id = await scalar<string>(pg, "(select id::text from public.products where is_active order by name limit 1)");
  const body = JSON.stringify({ event_id: randomUUID(), shop_id: 1, product_id, grams: 100 });
  return (await postSpoilage(new Request("http://shop.test/api/pos/spoilage", { method: "POST", body }))).status;
};
const storedSwitches = async () => (await count(pg, "feature_setting_changes")) + (await count(pg, "feature_settings", "not baseline"));

beforeEach(async () => {
  vi.stubEnv("PUBLIC_DEMO", "1");
  await visitor();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await pg?.close();
});

describe("Funciones in the public demo", () => {
  it("sells in two shops, weighs on the simulator, and says so to the tills", async () => {
    use(await markedProject());
    expect(await tills()).toEqual([true, true, false]);
    const { features } = PosInventoryResponseSchema.parse(await (await getInventory(new Request("http://shop.test/api/pos/inventory"))).json());
    expect(([1, 2, 3] as const).map((shop) => isOn(features ?? [], "scale_simulator", shop))).toEqual([true, true, true]);
    // Whatever the migration decided when it was applied: a demo that already had sales would keep every till on.
    await pg.exec("update public.feature_settings set enabled = true where baseline");
    expect(await tills()).toEqual([true, true, false]);
  });

  it("keeps a visitor's changes in their own browser", async () => {
    use(await loadedDemo());
    expect(await change({ key: "waste", shop_id: 1, enabled: false })).toEqual({ ok: true, data: null });
    expect(await waste()).toBe(403);
    expect((await loadFeatureMenu(20)).changes).toMatchObject([{ key: "waste", shop_id: 1, old_enabled: null, new_enabled: false, changed_by: "owner" }]);
    const first = myBrowser();

    await visitor();
    expect(await waste()).toBe(201);
    expect(await loadFeatureMenu(20)).toMatchObject({ revision: 0, changes: [] });

    await visitor(first);
    expect(await waste()).toBe(403);
    expect(await restoreFeatureDefaults({ expected_revision: 1 })).toEqual({ ok: true, data: null });
    expect(await waste()).toBe(201);

    expect(await storedSwitches()).toBe(0);
    expect(await scalar<boolean>(pg, "public.public_demo_marker()")).toBe(true);
  });

  it("does not turn off a till that sells, and lets a visitor try the third one", async () => {
    use(await markedProject());
    for (const shop of [1, 2] as const) {
      expect(await change({ key: "till", shop_id: shop, enabled: false })).toMatchObject({ ok: false, error: { code: "DEMO_LIMIT", message: expect.stringContaining("no se puede apagar") } });
    }
    expect(await change({ key: "till", shop_id: 3, enabled: true })).toMatchObject({ ok: true });
    expect(await tills()).toEqual([true, true, true]);
    expect(await change({ key: "till", shop_id: 3, enabled: false })).toMatchObject({ ok: true });
    expect(await tills()).toEqual([true, true, false]);
  });

  it("ignores a cookie somebody wrote by hand", async () => {
    use(await markedProject());
    const edited = (value: unknown) => cookieJar.set(VISITOR_SWITCHES_COOKIE, { value: Buffer.from(JSON.stringify(value)).toString("base64url") });
    edited({ revision: 1, from: null, on: [["till", 1, false], ["till", null, false], ["nothing", 2, true]], log: [] });
    expect(await tills()).toEqual([true, true, false]);
    for (const broken of [{ revision: "x" }, { revision: 1, from: null, on: [["till", 1]], log: [] }, "no"]) {
      edited(broken);
      expect(await loadFeatureMenu(20)).toMatchObject({ revision: 0, changes: [] });
      expect(await tills()).toEqual([true, true, false]);
    }
  });

  it("refuses a change decided on an older view, as in a shop", async () => {
    use(await markedProject());
    expect(await change({ key: "offers", shop_id: null, enabled: false })).toMatchObject({ ok: true });
    expect(await changeFeatureSwitches({ expected_revision: 0, changes: [{ key: "waste", shop_id: 1, enabled: false }] })).toMatchObject({ ok: false, error: { code: "SETTINGS_CONFLICT" } });
  });

  it("fits every switch and the history in one cookie", async () => {
    use(await markedProject());
    for (const key of FEATURE_KEYS.filter((k) => FEATURES[k].locked === undefined && FEATURES[k].keepOne === undefined)) {
      const seen = (await loadFeatureMenu(0)).overrides;
      const moved = scopesOf(key).map((shop_id) => ({ key, shop_id, enabled: !switchValue(seen, key, shop_id) })).filter((c) => key !== "till" || c.enabled);
      expect(await change(...moved), key).toMatchObject({ ok: true });
    }
    const cookie = cookieJar.get(VISITOR_SWITCHES_COOKIE);
    expect(cookie?.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(VISITOR_SWITCHES_COOKIE.length + (cookie?.value.length ?? 0)).toBeLessThan(4_000);
    expect((await loadFeatureMenu(20)).changes).toHaveLength(10);
  });

  it("writes a real shop's switches to its database, even with the flag set by mistake", async () => {
    use(await markedProject());
    await pg.exec("insert into public.suppliers (name) values ('Proveedor real')");
    await visitor();
    expect(await change({ key: "waste", shop_id: 1, enabled: false })).toMatchObject({ ok: true });
    expect(await storedSwitches()).toBe(2);
    expect(cookieJar.has(VISITOR_SWITCHES_COOKIE)).toBe(false);
  });
});
