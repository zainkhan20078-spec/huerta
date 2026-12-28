import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";

/**
 * What a "use client" file exports is only a stand-in for the code that is drawn on the server. A
 * component may be drawn there, but a hook, a function or a constant from such a file is not itself:
 * using it fails when the page is drawn, and neither the types nor the build nor a test that renders
 * the component says so before. It has happened twice, on screens that only some days show. Whatever
 * both sides need belongs in a file without "use client".
 */

const SRC = fileURLToPath(new URL("../../src", import.meta.url));
const ENTRY = /[\\/]app[\\/](.*[\\/])?(page|layout|route|error|global-error|not-found|loading|template|default|manifest|sitemap|robots|icon|opengraph-image)\.tsx?$|[\\/]src[\\/](proxy|instrumentation)\.ts$/;

const filesIn = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? filesIn(file) : /\.(ts|tsx|mjs)$/.test(entry.name) ? [file] : [];
  });

function resolveImport(from: string, name: string): string | undefined {
  const base = name.startsWith("@/") ? path.join(SRC, name.slice(2)) : name.startsWith(".") ? path.join(path.dirname(from), name) : null;
  if (base === null) return undefined;
  return [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, path.join(base, "index.ts"), path.join(base, "index.tsx")].find((file) => existsSync(file) && statSync(file).isFile());
}

interface Source {
  onClient: boolean;
  /** The file, and the names taken from it. */
  imports: Array<{ file: string; names: string[] }>;
  /** Names used otherwise than as `<Name>` or as a type. */
  values: ReadonlySet<string>;
}

function read(file: string): Source {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const [first] = source.statements;
  const onClient = first !== undefined && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use client";
  const imports: Source["imports"] = [];
  for (const statement of source.statements) {
    if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
    if (ts.isExportDeclaration(statement) ? statement.isTypeOnly : clause?.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    const target = resolveImport(file, statement.moduleSpecifier.text);
    if (target === undefined) continue;
    const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements.filter((e) => !e.isTypeOnly).map((e) => e.name.text) : [];
    imports.push({ file: target, names: [...(clause?.name ? [clause.name.text] : []), ...named] });
  }
  const values = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isIdentifier(node)) {
      const { parent } = node;
      const tag = (ts.isJsxOpeningLikeElement(parent) || ts.isJsxClosingElement(parent)) && parent.tagName === node;
      const label = (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent)) && parent.name === node;
      if (!tag && !label) values.add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { onClient, imports, values };
}

it("nothing drawn on the server uses a hook, a function or a constant of a \"use client\" file", () => {
  const sources = new Map<string, Source>();
  const get = (file: string): Source => sources.get(file) ?? sources.set(file, read(file)).get(file)!;
  const name = (file: string) => path.relative(SRC, file).replaceAll("\\", "/");
  const reached = new Set(filesIn(SRC).filter((file) => ENTRY.test(file)));
  const wrong: string[] = [];
  for (const file of reached) {
    const { onClient, imports, values } = get(file);
    if (onClient) continue;
    for (const { file: target, names } of imports) {
      if (get(target).onClient) wrong.push(...names.filter((n) => values.has(n)).map((n) => `${name(file)} uses ${n} of ${name(target)}`));
      else reached.add(target); // a Set is walked to its end, with what is added on the way
    }
  }
  expect(reached.size).toBeGreaterThan(150);
  expect(wrong).toEqual([]);
});
