/**
 * Lets a build script import the app's own TypeScript, as next build compiles it: the demo's images are
 * made by the very code a server runs (scripts/lib/demo-images.mjs). Node's own hooks and the compiler
 * the project has: no other tool.
 */
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
  resolve(specifier, context, nextResolve) {
    // "@/…" is src/… (tsconfig.json), and an import names no ending.
    const alias = specifier.startsWith("@/");
    if (alias || (specifier.startsWith(".") && context.parentURL?.endsWith(".ts"))) {
      for (const ending of [".ts", "/index.ts", ""]) {
        const url = alias ? new URL(`../../src/${specifier.slice(2)}${ending}`, import.meta.url) : new URL(specifier + ending, context.parentURL);
        if ((ending !== "" || alias) && existsSync(url)) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.endsWith(".ts")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
