import { describe, expect, it } from "vitest";
import { clearedEntries } from "@/components/admin/unloading/LeftoverList";
import { autoMatchedLineId } from "@/lib/admin/drafts";
import { leftoverSummary, splitLeftovers } from "@/lib/admin/leftovers";
import { preferredLine, rankCandidates, type MatchCandidate } from "@/lib/ai/matching";
import { makeAnalysis, makeDraft } from "./fixtures";

/** CDN.md section 6, D2 to D5: what is left over, and which delivery a photo of crates belongs to. */

const TODAY = "2026-12-28";
const published = (day: string, over = {}) => makeDraft({ status: "published", published_at: `${day}T08:00:00+00:00`, ...over });

describe("leftover crates", () => {
  it("keeps today's delivery apart and folds the older ones, oldest first", () => {
    const lines = [published(TODAY), published("2026-12-27", { product_name: "Kiwi", crates_bought: 1 }), published("2026-12-19", { product_name: "Cebolla", crates_bought: 2 })];
    const split = splitLeftovers(lines, TODAY);
    expect([split.today.length, split.old.map((l) => l.product_name)]).toEqual([1, ["Cebolla", "Kiwi"]]);
    expect(leftoverSummary(split.old, TODAY)).toBe("2 productos, 3 cajas. La más antigua, de hace 9 días.");
    expect(leftoverSummary(split.old.slice(1), TODAY)).toBe("1 producto, 1 caja. De ayer.");
  });

  it("lists those cleared together as one entry with one way back", () => {
    const line = { product_name: "Kiwi", crates: 1, closed_at: "2026-12-28T09:00:00+00:00" };
    const entries = clearedEntries([
      { ...line, invoice_line_id: "a", reason: "cleared" },
      { ...line, invoice_line_id: "b", crates: 2, reason: "cleared" },
      { ...line, invoice_line_id: "c", product_name: "Cebolla", reason: "not_arrived" },
    ]);
    expect(entries.map((e) => [e.text, e.ids])).toEqual([
      ["Cebolla, 1 caja, no llegó", ["c"]],
      ["2 productos, 3 cajas, quitadas todas juntas", ["a", "b"]],
    ]);
  });
});

describe("the delivery a photo of crates belongs to (D3, D4)", () => {
  const line = (id: string, invoice_date: string, left: number, brand: string | null = null): MatchCandidate => ({
    invoice_line_id: id,
    product_name: "Tomate daniela",
    raw_product_name: "TOMATE DANIELA",
    brand_name: brand,
    remaining_unallocated_crates: left,
    invoice_date,
  });

  it("is the newest one, whatever it has left", () => {
    for (const crateCount of [8, 10, 12]) {
      const ranked = rankCandidates([line("old", "2026-12-19", 12), line("new", TODAY, 10)], { produce: "tomate", brand: null, crateCount });
      expect([ranked[0].invoice_line_id, preferredLine(ranked, "old")]).toEqual(["new", "new"]);
    }
  });

  it("is the older one when the brand on the crate says so", () => {
    const ranked = rankCandidates([line("old", "2026-12-19", 12, "Agroebro"), line("new", TODAY, 10, "Huerta Sol")], { produce: "tomate", brand: "Agroebro", crateCount: 8 });
    expect(preferredLine(ranked, "old")).toBe("old");
  });

  it("is never taken by itself when it is of another day", () => {
    const old = published("2026-12-19");
    const fresh = published(TODAY);
    const pick = (id: string) => autoMatchedLineId(makeAnalysis({ matched_invoice_line_id: id }), [old, fresh], TODAY);
    expect([pick(old.invoice_line_id), pick(fresh.invoice_line_id)]).toEqual([null, fresh.invoice_line_id]);
  });
});
