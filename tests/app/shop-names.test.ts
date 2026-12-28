import { Children, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeResult } from "../support/fake-supabase";

/**
 * F13: the launcher, the till's PIN screen and the till's tab title show the configured
 * shops.name, and fall back to "Tienda 1" (never the spec's English "Shop 1") when the names
 * cannot be read.
 */

type ShopRow = { id: number; name: string };

const db = vi.hoisted(() => ({ shops: null as ShopRow[] | null, connection: vi.fn(async () => undefined) }));

// connection() needs a real request scope; the launcher calls it to render per request.
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: db.connection }));

/** The shops table answers db.shops, or a database error while it is null. */
function shopsResult(): FakeResult {
  return db.shops ? { data: db.shops, error: null } : { data: null, error: { message: "connection refused" } };
}

vi.mock("@/lib/supabase/server", async () => {
  const { createFakeSupabase } = await import("../support/fake-supabase");
  return { getServiceClient: () => createFakeSupabase({ query: shopsResult }).client };
});

const { default: Home } = await import("@/app/page");
const { default: LoginPage } = await import("@/app/login/page");
const { generateMetadata } = await import("@/app/pos/[shopId]/page");

type Props = { children?: ReactNode; href?: unknown; detail?: unknown };

/** Visits the props of every element in a page's tree (components are not rendered). */
function walk(node: ReactNode, visit: (props: Props) => void): void {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Props>(child)) continue;
    visit(child.props);
    walk(child.props.children, visit);
  }
}

function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") return String(child);
      return isValidElement<Props>(child) ? textOf(child.props.children) : "";
    })
    .join("");
}

/** The launcher's till buttons as "href: label". */
async function launcherTills(): Promise<string[]> {
  const tills: string[] = [];
  walk(await Home(), (props) => {
    if (typeof props.href === "string" && props.href.startsWith("/pos/")) tills.push(`${props.href}: ${textOf(props.children)}`);
  });
  return tills;
}

/** The PIN screen's line under the heading: which till, or the owner's area. */
async function loginDetail(next: string | undefined): Promise<string | null> {
  let detail: string | null = null;
  walk(await LoginPage({ searchParams: Promise.resolve({ next }) }), (props) => {
    if (typeof props.detail === "string") detail = props.detail;
  });
  return detail;
}

async function tillTitle(shopId: string): Promise<unknown> {
  return (await generateMetadata({ params: Promise.resolve({ shopId }) })).title;
}

beforeEach(() => {
  db.shops = [
    { id: 1, name: "Delicias" },
    { id: 2, name: "Actur" },
    { id: 3, name: "  " },
  ];
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => vi.restoreAllMocks());

describe("configured shop names", () => {
  it("the launcher labels each till with its shop name (a blank name reads Tienda 3), per request", async () => {
    expect(await launcherTills()).toEqual(["/pos/1: Delicias", "/pos/2: Actur", "/pos/3: Tienda 3"]);
    expect(db.connection).toHaveBeenCalled();
  });

  it("a till's PIN screen names its shop; the owner's PIN screen reads no names", async () => {
    expect(await loginDetail("/pos/2")).toBe("Caja de Actur");
    db.shops = null;
    expect(await loginDetail("/admin")).toBe("Acceso del encargado");
    expect(await loginDetail(undefined)).toBe("Acceso del encargado");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("the till's tab title names its shop; an id that is not a shop gets the plain title", async () => {
    expect(await tillTitle("1")).toBe("Caja Delicias");
    expect(await tillTitle("9")).toBe("Caja");
  });
});

describe("when the shop names cannot be read", () => {
  beforeEach(() => {
    db.shops = null;
  });

  it("every screen still renders, with Tienda labels, and the failure is logged per screen", async () => {
    expect(await launcherTills()).toEqual(["/pos/1: Tienda 1", "/pos/2: Tienda 2", "/pos/3: Tienda 3"]);
    expect(await loginDetail("/pos/3")).toBe("Caja de Tienda 3");
    expect(await tillTitle("2")).toBe("Caja Tienda 2");
    // The launcher also reads the feature switches, which fail here too (their own tests cover that).
    const logged = vi.mocked(console.warn).mock.calls.map((call) => JSON.parse(String(call[0])));
    const sources = logged.filter((line) => line.event !== "features.settings_unavailable");
    expect(sources).toMatchObject([
      { event: "shops.names_unavailable", source: "launcher" },
      { event: "shops.names_unavailable", source: "login" },
      { event: "shops.names_unavailable", source: "pos.title" },
    ]);
  });
});
