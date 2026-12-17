import { describe, expect, it } from "vitest";
import {
  brandSimilarity,
  diceSimilarity,
  rankCandidates,
  resolveMatch,
  textSimilarity,
  type MatchCandidate,
  type RankedCandidate,
} from "@/lib/ai/matching";

const ID = {
  daniela: "11111111-1111-4111-8111-111111111111",
  rama: "22222222-2222-4222-8222-222222222222",
  naranja: "33333333-3333-4333-8333-333333333333",
  ghost: "99999999-9999-4999-8999-999999999999",
};

function candidate(id: string, product: string, brand: string | null, remaining = 10): MatchCandidate {
  return { invoice_line_id: id, product_name: product, raw_product_name: product.toUpperCase(), brand_name: brand, remaining_unallocated_crates: remaining };
}

const CANDIDATES = [
  candidate(ID.daniela, "Tomate daniela", "Agroebro", 20),
  candidate(ID.rama, "Tomate rama", "Huerta Pérez", 15),
  candidate(ID.naranja, "Naranja navel", "Agroebro", 30),
];

describe("similarity primitives", () => {
  it("diceSimilarity is 1 for equal strings and 0 for unrelated ones", () => {
    expect(diceSimilarity("tomate", "tomate")).toBe(1);
    expect(diceSimilarity("tomate", "kiwi")).toBe(0);
    expect(diceSimilarity("", "x")).toBe(0);
  });

  it("textSimilarity is accent/case/plural insensitive and covers the detected tokens", () => {
    expect(textSimilarity("tomate", "Tomate daniela")).toBe(1);
    expect(textSimilarity("TOMATES", "Tomate rama")).toBe(1);
    expect(textSimilarity("plátanos", "Platano de Canarias")).toBe(1);
    expect(textSimilarity("limones", "Limón")).toBe(1);
    expect(textSimilarity("naranja", "Tomate daniela")).toBeLessThan(0.3);
    expect(textSimilarity("", "Tomate")).toBe(0);
  });

  it("maps English produce names the model may emit", () => {
    expect(textSimilarity("tomatoes", "Tomate daniela")).toBe(1);
    expect(textSimilarity("red pepper", "Pimiento rojo")).toBe(1);
  });

  it("brandSimilarity handles case, accents and containment", () => {
    expect(brandSimilarity("AGROEBRO", "Agroebro")).toBe(1);
    expect(brandSimilarity("Hnos Pérez", "Frutas Hnos. Perez S.L.")).toBeGreaterThanOrEqual(0.9);
    expect(brandSimilarity("Zespri", "Agroebro")).toBeLessThan(0.3);
    expect(brandSimilarity(null, "Agroebro")).toBeNull();
    expect(brandSimilarity("Agroebro", null)).toBeNull();
  });
});

describe("rankCandidates", () => {
  it("ranks by produce and uses the crate brand to separate lines of the same produce", () => {
    const ranked = rankCandidates(CANDIDATES, { produce: "tomate", brand: "HUERTA PEREZ", crateCount: 5 });
    expect(ranked.map((c) => c.invoice_line_id)).toEqual([ID.rama, ID.daniela, ID.naranja]);
    expect(ranked[0].score).toBe(1);
    expect(ranked[0].brand_score).toBe(1);
    expect(ranked[2].score).toBeLessThan(0.6);
  });

  it("scores produce-only evidence lower when brands cannot be compared", () => {
    const ranked = rankCandidates([candidate(ID.daniela, "Tomate daniela", null)], { produce: "tomate", brand: null, crateCount: 1 });
    expect(ranked[0].score).toBe(0.9);
    expect(ranked[0].brand_score).toBeNull();
  });

  it("penalises lines with fewer remaining crates than detected", () => {
    const [few] = rankCandidates([candidate(ID.daniela, "Tomate daniela", null, 3)], { produce: "tomate", brand: null, crateCount: 10 });
    const [many] = rankCandidates([candidate(ID.daniela, "Tomate daniela", null, 30)], { produce: "tomate", brand: null, crateCount: 10 });
    expect(few.score).toBeLessThan(many.score);
  });

  it("breaks ties by remaining crates, then by input order", () => {
    const ranked = rankCandidates(
      [candidate(ID.daniela, "Tomate", null, 5), candidate(ID.rama, "Tomate", null, 9), candidate(ID.naranja, "Tomate", null, 9)],
      { produce: "tomate", brand: null, crateCount: 1 },
    );
    expect(ranked.map((c) => c.invoice_line_id)).toEqual([ID.rama, ID.naranja, ID.daniela]);
  });

  it("gives zero produce score without a detected produce", () => {
    const ranked = rankCandidates(CANDIDATES, { produce: null, brand: null, crateCount: 1 });
    expect(ranked.every((c) => c.score === 0)).toBe(true);
  });
});

function rc(id: string, score: number): RankedCandidate {
  return { ...candidate(id, "x", null), score, produce_score: score, brand_score: null };
}

describe("resolveMatch", () => {
  it("keeps Gemini's pick when the ranking agrees and boosts confidence", () => {
    const d = resolveMatch({ ranked: [rc(ID.rama, 0.9), rc(ID.daniela, 0.5)], geminiLineId: ID.rama, geminiConfidence: 0.8 });
    expect(d).toEqual({ matchedId: ID.rama, confidence: 0.98, agreement: "agree" });
  });

  it("treats a pick tied with the top score as agreement", () => {
    const d = resolveMatch({ ranked: [rc(ID.rama, 0.9), rc(ID.daniela, 0.87)], geminiLineId: ID.daniela, geminiConfidence: 0.6 });
    expect(d.matchedId).toBe(ID.daniela);
    expect(d.agreement).toBe("agree");
  });

  it("matches ids case-insensitively", () => {
    const d = resolveMatch({ ranked: [rc(ID.rama, 0.9)], geminiLineId: ID.rama.toUpperCase(), geminiConfidence: 0.7 });
    expect(d.matchedId).toBe(ID.rama);
  });

  it("drops an id that is not a candidate and falls back to the ranking", () => {
    const d = resolveMatch({ ranked: [rc(ID.rama, 0.8)], geminiLineId: ID.ghost, geminiConfidence: 0.99 });
    expect(d).toEqual({ matchedId: ID.rama, confidence: 0.6, agreement: "deterministic" });
    const none = resolveMatch({ ranked: [rc(ID.rama, 0.5)], geminiLineId: ID.ghost, geminiConfidence: 0.99 });
    expect(none).toEqual({ matchedId: null, confidence: 0, agreement: "none" });
  });

  it("on disagreement keeps Gemini only from 0.75 confidence, with reduced confidence", () => {
    const d = resolveMatch({ ranked: [rc(ID.rama, 0.9), rc(ID.daniela, 0.2)], geminiLineId: ID.daniela, geminiConfidence: 0.8 });
    expect(d).toEqual({ matchedId: ID.daniela, confidence: 0.48, agreement: "ai_override" }); // 0.8 × (0.5 + 0.1)
  });

  it("on disagreement with low AI confidence takes the top line when its score >= 0.6", () => {
    const d = resolveMatch({ ranked: [rc(ID.rama, 0.9), rc(ID.daniela, 0.2)], geminiLineId: ID.daniela, geminiConfidence: 0.5 });
    expect(d).toEqual({ matchedId: ID.rama, confidence: 0.68, agreement: "deterministic" }); // 0.9 × 0.75 = 0.675 -> 0.68
  });

  it("on disagreement with low AI confidence and a weak ranking returns no match", () => {
    const d = resolveMatch({ ranked: [rc(ID.rama, 0.55), rc(ID.daniela, 0.1)], geminiLineId: ID.daniela, geminiConfidence: 0.5 });
    expect(d).toEqual({ matchedId: null, confidence: 0, agreement: "none" });
  });

  it("when Gemini finds no match: agrees on null, or yields to a strong ranking unless confident", () => {
    expect(resolveMatch({ ranked: [rc(ID.rama, 0.4)], geminiLineId: null, geminiConfidence: 0.9 }).agreement).toBe("agree_none");
    expect(resolveMatch({ ranked: [rc(ID.rama, 0.9)], geminiLineId: null, geminiConfidence: 0.9 })).toEqual({
      matchedId: null,
      confidence: 0,
      agreement: "ai_override",
    });
    expect(resolveMatch({ ranked: [rc(ID.rama, 0.9)], geminiLineId: null, geminiConfidence: 0.3 }).matchedId).toBe(ID.rama);
  });

  it("returns no match without candidates and clamps bad confidences", () => {
    expect(resolveMatch({ ranked: [], geminiLineId: ID.rama, geminiConfidence: 1 })).toEqual({ matchedId: null, confidence: 0, agreement: "none" });
    const d = resolveMatch({ ranked: [rc(ID.rama, 1)], geminiLineId: ID.rama, geminiConfidence: Number.NaN });
    expect(d.confidence).toBe(1);
  });

  it("works end-to-end with rankCandidates", () => {
    const ranked = rankCandidates(CANDIDATES, { produce: "naranjas", brand: "Agroebro", crateCount: 6 });
    const d = resolveMatch({ ranked, geminiLineId: ID.naranja, geminiConfidence: 0.85 });
    expect(d.matchedId).toBe(ID.naranja);
    expect(d.confidence).toBeGreaterThan(0.9);
  });
});
