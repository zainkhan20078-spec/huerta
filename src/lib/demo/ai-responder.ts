import type { Part } from "@google/genai";
import { z } from "zod";
import { CrateAnalysisSchema } from "../ai/crate-analysis";
import { AiError } from "../ai/errors";
import { InvoiceExtractionSchema, InvoiceUnitExtractionSchema } from "../ai/invoice-extraction";
import { zodSummary } from "../log";
import { demoCrateAnalysis, demoInvoiceExtraction } from "./ai-fixtures";

/**
 * Gemini stand-in for demo mode without GEMINI_API_KEY (isDemoAi() in ./config.ts, never
 * true in production). generateStructured (src/lib/ai/gemini.ts) calls it instead of the API
 * and validates the answer with the request's own Zod schema, like a real Gemini answer.
 *
 * It reads the request the way Gemini does: the attached file, and the JSON list on the last
 * line of the prompt (buildInvoiceUserPrompt / buildCrateUserPrompt).
 */

export interface DemoAiRequest {
  parts: readonly Part[];
  zodSchema: z.ZodType;
}

/** buildInvoiceUserPrompt: the EXISTING PRODUCTS names. */
const ExistingNamesSchema = z.array(z.string());

/** buildCrateUserPrompt: the CANDIDATE LINES (CratePromptCandidate). */
const CandidatesSchema = z.array(
  z.object({ id: z.string(), product: z.string(), brand: z.string().nullable(), remaining_crates: z.number() }),
);

function promptList<S extends z.ZodType>(parts: readonly Part[], schema: S): z.output<S> {
  const text = parts.map((part) => part.text ?? "").join("\n");
  let data: unknown;
  try {
    data = JSON.parse(text.slice(text.lastIndexOf("\n") + 1));
  } catch {
    throw new AiError("AI_BAD_OUTPUT", "demo: the prompt does not end with a JSON list");
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new AiError("AI_BAD_OUTPUT", `demo: unexpected prompt list (${zodSummary(parsed.error)})`);
  return parsed.data;
}

/** Size in bytes of the attached scan or photo: varies the canned answer from one file to the next. */
export function attachedBytes(parts: readonly Part[]): number {
  const data = parts.find((part) => part.inlineData?.data)?.inlineData?.data ?? "";
  return Buffer.byteLength(data, "base64");
}

/** The canned answer for a factura scan or a crate photo; AiError for any other request. */
export function demoStructuredOutput(request: DemoAiRequest): unknown {
  if (request.zodSchema === InvoiceExtractionSchema || request.zodSchema === InvoiceUnitExtractionSchema) {
    return demoInvoiceExtraction(attachedBytes(request.parts), promptList(request.parts, ExistingNamesSchema));
  }
  if (request.zodSchema === CrateAnalysisSchema) {
    const candidates = promptList(request.parts, CandidatesSchema).map((c) => ({
      invoice_line_id: c.id,
      product_name: c.product,
      brand_name: c.brand,
      remaining: c.remaining_crates,
    }));
    return demoCrateAnalysis(candidates, attachedBytes(request.parts));
  }
  throw new AiError("AI_NOT_CONFIGURED", "demo: no canned answer for this request (set GEMINI_API_KEY)");
}
