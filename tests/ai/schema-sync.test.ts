import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CRATE_ANALYSIS_JSON_SCHEMA, CrateAnalysisSchema } from "@/lib/ai/crate-analysis";
import type { GeminiJsonSchema } from "@/lib/ai/gemini-schema";
import { INVOICE_EXTRACTION_JSON_SCHEMA, InvoiceExtractionSchema } from "@/lib/ai/invoice-extraction";

/**
 * The Gemini response schemas are written by hand (Gemini supports only a JSON Schema
 * subset); this test keeps them structurally identical to their Zod twins, which validate
 * the model output. Both are normalised to: types (integer ≡ number, nullable ≡ +"null"),
 * properties, required, items, enum and explicit numeric bounds.
 */

interface Normalized {
  types: string[];
  properties?: Record<string, Normalized>;
  required?: string[];
  items?: Normalized;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function normalize(node: unknown): Normalized {
  if (!isRecord(node)) throw new Error("schema node must be an object");
  if (Array.isArray(node.anyOf)) {
    const branches = node.anyOf.map(normalize);
    const nonNull = branches.filter((b) => !(b.types.length === 1 && b.types[0] === "null"));
    if (nonNull.length !== 1) throw new Error("only nullable anyOf is supported");
    const base = nonNull[0];
    return nonNull.length === branches.length ? base : { ...base, types: [...base.types, "null"].sort() };
  }
  const rawTypes: unknown[] = Array.isArray(node.type) ? node.type : [node.type];
  const out: Normalized = { types: rawTypes.map((t) => (t === "integer" ? "number" : String(t))).sort() };
  if (isRecord(node.properties)) {
    out.properties = Object.fromEntries(Object.entries(node.properties).map(([k, v]) => [k, normalize(v)]));
  }
  if (Array.isArray(node.required)) out.required = node.required.map(String).sort();
  if (node.items !== undefined) out.items = normalize(node.items);
  if (Array.isArray(node.enum)) out.enum = node.enum.map(String).sort();
  for (const key of ["minimum", "maximum", "minItems", "maxItems"] as const) {
    const v = node[key];
    // Zod emits ±MAX_SAFE_INTEGER for .int(): not a real constraint.
    if (typeof v === "number" && Math.abs(v) < Number.MAX_SAFE_INTEGER) out[key] = v;
  }
  return out;
}

const SUPPORTED_KEYWORDS = new Set([
  "type", "description", "properties", "required", "propertyOrdering", "items", "enum", "minimum", "maximum", "minItems", "maxItems",
]);

function walk(schema: GeminiJsonSchema, visit: (node: GeminiJsonSchema, path: string) => void, path = "$"): void {
  visit(schema, path);
  for (const [k, child] of Object.entries(schema.properties ?? {})) walk(child, visit, `${path}.${k}`);
  if (schema.items) walk(schema.items, visit, `${path}[]`);
}

const PAIRS = [
  { name: "invoice extraction", gemini: INVOICE_EXTRACTION_JSON_SCHEMA, zod: InvoiceExtractionSchema },
  { name: "crate analysis", gemini: CRATE_ANALYSIS_JSON_SCHEMA, zod: CrateAnalysisSchema },
] as const;

describe.each(PAIRS)("$name schema", ({ gemini, zod }) => {
  it("matches its Zod schema (keys, required, enums, nullability, bounds)", () => {
    expect(normalize(gemini)).toEqual(normalize(z.toJSONSchema(zod)));
  });

  it("uses only keywords Gemini's responseJsonSchema supports", () => {
    walk(gemini, (node, path) => {
      for (const key of Object.keys(node)) expect(SUPPORTED_KEYWORDS.has(key), `${path}.${key}`).toBe(true);
    });
  });

  it("requires every property and orders them as declared", () => {
    walk(gemini, (node, path) => {
      if (!node.properties) return;
      const keys = Object.keys(node.properties);
      expect(node.required, path).toEqual(keys);
      expect(node.propertyOrdering, path).toEqual(keys);
    });
  });
});

describe("normalize (test helper)", () => {
  it("detects drift between the two schemas", () => {
    const zodSchema = z.object({ a: z.string().nullable(), b: z.enum(["x", "y"]) });
    const drifted: GeminiJsonSchema = { type: "object", properties: { a: { type: "string" }, b: { type: "string", enum: ["x"] } }, required: ["a", "b"] };
    expect(normalize(drifted)).not.toEqual(normalize(z.toJSONSchema(zodSchema)));
  });
});
