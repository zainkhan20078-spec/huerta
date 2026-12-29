// Puts the example steps into the working tree, for the browser: node tests/support/example-steps/use.mjs on | off
// For e2e/closing-steps.spec.ts only. Never commit what "on" writes: tests/closing/shell.test.ts fails while it is there.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const PARTS = { counts: "countsStep", "scale-sales": "scaleSalesStep", cash: "cashStep" };
const FILES = [...Object.keys(PARTS).map((f) => `src/components/pos/closing/${f}/step.tsx`), "src/lib/features/registry.ts"];
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

if (process.argv[2] === "off") {
  git("checkout", "--", ...FILES);
} else {
  if (git("status", "--porcelain", "--", ...FILES).trim() !== "") throw new Error(`Commit these first: ${FILES.join(", ")}`);
  for (const [folder, name] of Object.entries(PARTS)) writeFileSync(`src/components/pos/closing/${folder}/step.tsx`, `export { ${name} } from "../../../../../tests/support/example-steps/steps";\n`);
  const registry = FILES.at(-1);
  const text = readFileSync(registry, "utf8").replace(/\r\n/g, "\n");
  const on = (source, key) => source.replace(new RegExp(`(\\n  ${key}: \\{[\\s\\S]*?)\\n    pending: true,(\\n  \\},)`), "$1$2");
  writeFileSync(registry, ["scale_sales", "cash_count", "shelf_count"].reduce(on, text));
}
