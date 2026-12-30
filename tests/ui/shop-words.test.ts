import { describe, expect, it } from "vitest";
import { offlineNote } from "@/components/pos/closing/offline-note";
import { causes } from "@/lib/closing/cash-words";

describe("what a till says without a network", () => {
  it("asks to keep the screen open only where it cannot be opened again", () => {
    expect(offlineNote(false)).toContain("No cierres esta pantalla");
    expect(offlineNote(true)).not.toContain("No cierres");
  });
});

describe("what else a short drawer can be", () => {
  it("names a scale's total only where the day's money comes from one", () => {
    expect(causes("short", { scale: true, till: false })).toContain("total de la balanza");
    expect(causes("short", { scale: true, till: true })).not.toContain("balanza");
  });
});
