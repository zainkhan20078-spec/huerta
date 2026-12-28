import { describe, expect, it, vi } from "vitest";
import { DemoBanner } from "@/components/demo/DemoBanner";
import { DemoShell } from "@/components/demo/DemoShell";
import { openDemoShop } from "@/lib/public-demo/client";
import { elements } from "../support/elements";

const mocks = vi.hoisted(() => ({ after: vi.fn() }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "archivo" }) }));

const { default: RootLayout } = await import("@/app/layout");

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
