import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

/** The root layout is what starts the public demo's catch-up (src/app/layout.tsx). */

const mocks = vi.hoisted(() => ({ after: vi.fn(), demo: vi.fn(), catchUp: vi.fn() }));
vi.mock("next/server", () => ({ after: mocks.after, connection: async () => {} }));
vi.mock("geist/font/sans", () => ({ GeistSans: { variable: "sans" } }));
vi.mock("geist/font/mono", () => ({ GeistMono: { variable: "mono" } }));
vi.mock("@/lib/public-demo/state", () => ({ isPublicDemoForDisplay: mocks.demo }));
vi.mock("@/lib/public-demo/simulate", () => ({ runDemoCatchUp: mocks.catchUp }));

const { default: RootLayout } = await import("@/app/layout");

type Async = (props: unknown) => Promise<ReactElement<{ banner?: unknown }>>;

/** Renders the layout as React would, one level: its own element, or the demo's async one. */
async function render() {
  const element = RootLayout({ children: null }) as ReactElement;
  const inner = element.type as Async;
  return (inner.constructor.name === "AsyncFunction" ? await inner(element.props) : element) as ReactElement<{ banner?: unknown }>;
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("root layout", () => {
  it("catches the demo up after the response, and shows the banner", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    mocks.demo.mockResolvedValue(true);
    expect((await render()).props).toHaveProperty("banner", expect.objectContaining({ type: expect.any(Function) }));
    expect(mocks.after).toHaveBeenCalledOnce();
    expect(mocks.catchUp).not.toHaveBeenCalled();
    await (mocks.after.mock.calls[0][0] as () => unknown)();
    expect(mocks.catchUp).toHaveBeenCalledOnce();
  });

  it.each([
    ["", true],
    ["1", false],
  ])("does neither with PUBLIC_DEMO=%j and marker %s", async (flag, marker) => {
    vi.stubEnv("PUBLIC_DEMO", flag);
    mocks.demo.mockResolvedValue(marker);
    expect((await render()).props.banner).toBeFalsy();
    expect(mocks.after).not.toHaveBeenCalled();
  });
});
