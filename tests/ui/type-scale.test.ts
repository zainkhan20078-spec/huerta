import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * globals.css clears Tailwind's default type scale (`--text-*: initial`) and defines its own
 * tokens. A size class outside that set (text-xs, text-5xl, text-[13px]) then compiles to nothing
 * and the text silently inherits its parent's size, so nothing else would catch it.
 */
const ROOT = process.cwd();
const SRC = join(ROOT, "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/** The size tokens globals.css defines: `--text-lg: …` gives "lg"; `--text-lg--line-height` is not a size. */
function sizeTokens(): Set<string> {
  const css = readFileSync(join(SRC, "app", "globals.css"), "utf8");
  return new Set([...css.matchAll(/--text-([a-z0-9-]+):/g)].map((m) => m[1]).filter((name) => !name.includes("--")));
}

/** Tailwind's own size names, the ones a habit would type: text-xs … text-9xl. */
const SIZE_CLASS = /(?<![\w-])text-(xs|sm|base|lg|xl|\d+xl)(?![\w-])/g;
/** Arbitrary sizes such as text-[13px]: the scale has a token for every size it allows. */
const ARBITRARY_CLASS = /(?<![\w-])text-\[[^\]\s]*\]/g;

function findings(): string[] {
  const tokens = sizeTokens();
  const out: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, "utf8");
    const where = relative(ROOT, file).replaceAll("\\", "/");
    for (const m of text.matchAll(SIZE_CLASS)) if (!tokens.has(m[1])) out.push(`${where}: text-${m[1]}`);
    for (const m of text.matchAll(ARBITRARY_CLASS)) out.push(`${where}: ${m[0]}`);
  }
  return out;
}

describe("type scale", () => {
  it("reads the scale from globals.css", () => {
    expect([...sizeTokens()].sort()).toEqual(["2xl", "3xl", "4xl", "base", "lg", "readout", "readout-lg", "sm", "xl"]);
  });

  it("uses only the defined text sizes in src", () => {
    expect(findings()).toEqual([]);
  });
});
