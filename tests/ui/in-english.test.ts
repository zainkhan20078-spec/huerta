import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InEnglish, type InEnglishProps } from "@/components/demo/InEnglish";

const render = (props: Omit<InEnglishProps, "children">) => renderToStaticMarkup(createElement(InEnglish, props as InEnglishProps, "Choose a shop"));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("InEnglish", () => {
  it("shows nothing outside the public demo", () => {
    vi.stubEnv("PUBLIC_DEMO", "");
    expect(render({})).toBe("");
  });

  it("is a muted line marked as English in the public demo", () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(render({})).toBe('<p lang="en" class="text-sm font-normal text-ink-muted">Choose a shop</p>');
  });

  it("can sit inside a key and take its colour", () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(render({ as: "small", inherit: true, className: "block" })).toBe('<small lang="en" class="text-sm font-normal block">Choose a shop</small>');
  });
});
