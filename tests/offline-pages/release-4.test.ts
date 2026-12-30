import { createElement, isValidElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PurchaseWorkspace } from "@/components/admin/purchase/PurchaseWorkspace";
import type { PosTerminalProps } from "@/components/pos/PosTerminal";
import type { CopyMark as Mark } from "@/lib/offline-pages/mark";
import { shownUnitsOf, soldByUnit } from "@/lib/pos/unit-stock";
import { LiveCatalogStore } from "@/lib/pos/live-catalog-store";
import { tillProducts } from "@/lib/features/till";
import { offerOf } from "@/lib/pos/sale-items";
import { Browser, closeAll, NOON, open } from "../public-demo/harness";
import { elements } from "../support/elements";
import { asOwner, asStaff, resetRequest } from "../support/session";

/**
 * What a till's stored page holds: the page of /pos/N itself, over the real migrations and the demo's shop, with
 * packaged goods, offers, minimums and a shop on its own scale. The stored page is the page's text, so what is among the
 * props of PosTerminal is what a tablet has without a network.
 */

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", async (original) => ({ ...(await original<typeof import("@/lib/supabase/server")>()), getServiceClient: () => h.client }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }), usePathname: () => "/admin/compra" }));

const { default: PosPage } = await import("@/app/pos/[shopId]/page");
const { default: PurchasePage } = await import("@/app/admin/compra/page");

let visitor: Browser;
let shop: Awaited<ReturnType<typeof open>>;

beforeAll(async () => {
  shop = await open(NOON);
}, 180_000);
afterAll(closeAll);
beforeEach(() => {
  resetRequest();
  vi.useFakeTimers({ now: NOON, toFake: ["Date"] });
  visitor = new Browser();
  h.client = visitor.client(shop);
  return () => void vi.useRealTimers();
});

/** The page as the server draws it, and as it comes back out of its own text. */
async function pageOf(shopId: 1 | 3): Promise<{ till: PosTerminalProps; mark: Mark | null; text: string }> {
  const page = elements(await PosPage({ params: Promise.resolve({ shopId: String(shopId) }), searchParams: Promise.resolve({}) }));
  const props = page.find((e) => isValidElement(e) && "initial" in e.props)!.props as unknown as PosTerminalProps;
  const mark = (page.find((e) => "mark" in e.props)?.props.mark ?? null) as Mark | null;
  const text = JSON.stringify(props);
  return { till: JSON.parse(text) as PosTerminalProps, mark, text };
}

const keysIn = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keysIn) : typeof value === "object" && value !== null ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysIn(inner)]) : []);

describe("the stored page of a till that sells", () => {
  it("has packaged goods with their price, case, offer and minimum, and their stock in units", async () => {
    await asStaff(1);
    const { till, mark } = await pageOf(1);
    expect(mark).toMatchObject({ kind: "till", who: "staff-1" });
    const catalog = new LiveCatalogStore(till.initial, { drawnAt: NOON }).getSnapshot();
    const packaged = tillProducts(catalog.products, true, true).filter(soldByUnit);
    expect(packaged.length).toBeGreaterThanOrEqual(8);
    for (const p of packaged) expect([p.unit_price! > 0, p.units_per_case! > 0]).toEqual([true, true]);
    expect(packaged.some((p) => offerOf(p) !== null)).toBe(true);
    expect(packaged.some((p) => p.min_units != null)).toBe(true);
    // As a tile asks for it.
    const stocked = packaged.map((p) => shownUnitsOf(catalog, 1, p.id)).filter((s) => s.kind !== "unknown");
    expect(stocked.length).toBeGreaterThan(0);
    expect(Object.keys(catalog.units).length).toBeGreaterThan(0);
    expect(catalog.closing).not.toBeNull();
    expect(catalog.polledAt).toBe(NOON);
  });
});

describe("the stored page of a shop on its own scale", () => {
  it("has the prices to key in and what its closing asks for", async () => {
    await asStaff(3);
    const { till, mark } = await pageOf(3);
    expect(mark).toMatchObject({ who: "staff-3" });
    const { closing, features } = new LiveCatalogStore(till.initial, {}).getSnapshot();
    expect(closing?.prices?.length).toBeGreaterThan(0);
    expect(closing?.prices?.some((row) => row.unit_price !== null)).toBe(true);
    expect(closing?.scale_totals.length).toBeGreaterThan(0);
    expect(features?.some((f) => f.key === "till" && f.shop_id === 3 && !f.enabled)).toBe(true);
  });
});

describe("nothing of the owner's", () => {
  /** What only his screens show: what goods cost and leave, who sold them, what is doubted, what a drawer once came to. */
  const HIS = /cost|margin|markup|profit|supplier|invoice|doubtful|^asked$|^late$|unchecked|history|budget|report_/i;

  it.each([
    ["staff, a till that sells", 1, "staff"],
    ["staff, a shop on its scale", 3, "staff"],
    ["the owner himself at a till", 1, "owner"],
  ] as const)("%s: no key of it is on the page", async (_, id, role) => {
    await (role === "owner" ? asOwner() : asStaff(id));
    const { till } = await pageOf(id);
    // The drawer's `asked` is the question to the shop about a silent tablet, and is the shop's to answer.
    const cash = new Set(["cash"]);
    const without = JSON.parse(JSON.stringify(till, (key, value: unknown) => (cash.has(key) ? undefined : value))) as unknown;
    expect([...new Set(keysIn(without))].filter((key) => HIS.test(key))).toEqual([]);
    expect([...new Set(keysIn(till))].filter((key) => /cost|margin|markup|profit|supplier/i.test(key))).toEqual([]);
  });

  it("this test would see one", () => {
    expect(keysIn([{ a: { true_cost: 1 } }]).filter((key) => HIS.test(key))).toEqual(["true_cost"]);
  });
});

describe("the stored page of «Compra»", () => {
  const compra = async () => elements(await PurchasePage({ searchParams: Promise.resolve({}) }));

  it("has his order with packaged goods in cases, their minimums and money, and draws the list from that alone", async () => {
    await asOwner();
    const page = await compra();
    const props = JSON.parse(JSON.stringify(page.find((e) => e.type === PurchaseWorkspace)!.props)) as ComponentProps<typeof PurchaseWorkspace>;
    expect(page.find((e) => "mark" in e.props)?.props.mark).toMatchObject({ kind: "purchase", who: "owner" });
    expect(page.at(-1)?.props).toHaveProperty("mark"); // last: a page that stops half-way has none, and is not kept
    expect([props.priceChange, props.switches]).toEqual([true, { writing: true, money: true }]);

    const packaged = props.view.rows.filter((row) => row.category === "Envasados");
    expect(packaged.length).toBeGreaterThan(0);
    expect(packaged.every((row) => row.crateSize > 0 && row.crateSize < 100)).toBe(true); // units of a case, not grams
    // Beans are at their minimum in Tienda 1: a case is asked for, and why.
    const wanted = packaged.find((row) => row.crates > 0)!;
    expect(wanted.reasons.join(" ")).toMatch(/mínimo/i);

    // Drawn from the page's own text, as a phone does without a signal.
    const html = renderToStaticMarkup(createElement(PurchaseWorkspace, props));
    const list = html.slice(html.indexOf("data-market"));
    expect(list).toContain("Envasados");
    expect(list).toContain(`${wanted.name}: comprado`);
  });

  it("with the switch off the list is the same, and the phone is told to keep nothing", async () => {
    await asOwner();
    const viewOf = async () => {
      const page = await compra();
      return { mark: page.find((e) => "mark" in e.props)?.props.mark, props: page.find((e) => e.type === PurchaseWorkspace)!.props };
    };
    const on = await viewOf();
    await switchOff();
    const off = await viewOf();
    expect(off.mark).toBe("off");
    expect(off.props).toEqual(on.props);
  });
});

/** "Abrir sin red", as the owner's menu does it. */
async function switchOff(): Promise<void> {
  const menu = await visitor.client(shop).rpc("feature_settings_snapshot", { p_history: 0 });
  const { error } = await visitor.client(shop).rpc("set_feature_settings", { p_changes: [{ key: "offline_pages", shop_id: null, enabled: false }], p_expected_revision: (menu.data as { revision: number }).revision, p_changed_by: "owner" });
  expect(error).toBeNull();
}

describe("with «Abrir sin red» off", () => {
  it("the till gets exactly the same page, and the device is told to keep nothing", async () => {
    await asStaff(1);
    const on = await pageOf(1);
    await switchOff();
    const off = await pageOf(1);
    expect(off.mark).toBe("off");
    // The demo numbers its ledger by the visitor's changes, and the switch is one.
    const rest = ({ till }: typeof on) => ({ ...till, initial: { ...till.initial, features: till.initial.features?.filter((f) => f.key !== "offline_pages"), server_time: null, max_ledger_id: 0 } });
    expect(rest(off)).toEqual(rest(on));
  });
});
