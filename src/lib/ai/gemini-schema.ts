/**
 * The JSON Schema subset accepted by Gemini's `responseJsonSchema`
 * (type — including ["string","null"] for nullable —, properties, required, items,
 * enum, minimum/maximum, minItems/maxItems, description and the non-standard
 * propertyOrdering). Schemas are written by hand against this type and kept in sync
 * with their Zod twins by tests/ai/schema-sync.test.ts.
 */

export type GeminiSchemaType = "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";

export interface GeminiJsonSchema {
  type: GeminiSchemaType | readonly GeminiSchemaType[];
  description?: string;
  properties?: Readonly<Record<string, GeminiJsonSchema>>;
  required?: readonly string[];
  propertyOrdering?: readonly string[];
  items?: GeminiJsonSchema;
  enum?: readonly string[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

/**
 * Builds an object schema whose `required` and `propertyOrdering` are derived from the
 * property declaration order, so the three can never drift apart.
 */
export function objectSchema(properties: Readonly<Record<string, GeminiJsonSchema>>, description?: string): GeminiJsonSchema {
  const keys = Object.keys(properties);
  return {
    type: "object",
    ...(description ? { description } : {}),
    properties,
    required: keys,
    propertyOrdering: keys,
  };
}
