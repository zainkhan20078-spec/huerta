import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { DemoBanner } from "@/components/demo/DemoBanner";
import { DemoShell } from "@/components/demo/DemoShell";
import { openDemoShop } from "@/lib/public-demo/client";

const mocks = vi.hoisted(() => ({ after: vi.fn() }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "archivo" }) }));

const { default: RootLayout } = await import("@/app/layout");

/** Every element under `node`, without rendering components. */
function elements(node: unknown): ReactElement<{ children?: unknown }>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const element = node as ReactElement<{ children?: unknown }>;
  return [element, ...elements(element.props.children)];
}

describe("the root layout", () => {
  it("of a real shop has nothing of the demo", () => {
    const document = RootLayout({ children: "the page" });
    expect(elements(document).map((e) => e.type)).not.toContain(DemoShell);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("of the demo shows the banner, and opens the shop once the first screen is sent", () => {
    const shell = DemoShell({ children: "the page" });
    expect(elements(shell).map((e) => e.type)).toContain(DemoBanner);
    expect(mocks.after).toHaveBeenCalledExactlyOnceWith(openDemoShop);
  });
});
