import { describe, expect, it } from "vitest";
import { actionData, parseActionData, parseTextCommand, resolvePrefix, uuidPrefixBounds } from "@/lib/bot/commands";

const ID = "3f2c1a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b";

describe("parseActionData", () => {
  it("parses approve/reject payloads (any case) to a lower-case id", () => {
    expect(parseActionData(`approve:${ID}`)).toEqual({ action: "approve", transferId: ID });
    expect(parseActionData(`REJECT:${ID.toUpperCase()}`)).toEqual({ action: "reject", transferId: ID });
    expect(actionData("approve", ID)).toBe(`approve:${ID}`);
    expect(new TextEncoder().encode(actionData("approve", ID)).length).toBeLessThanOrEqual(64);
  });

  it("rejects anything else", () => {
    for (const bad of [undefined, "", "approve", `approve:${ID}x`, `delete:${ID}`, `approve: ${ID}`, "approve:3f2c1a4b5d6e4f708a9b0c1d2e3f4a5b----", `approve:${ID.replace(/-/g, "z")}`]) {
      expect(parseActionData(bad)).toBeNull();
    }
  });
});

describe("parseTextCommand", () => {
  it("parses Spanish and English verbs with a hex code", () => {
    expect(parseTextCommand("APROBAR 1a2b3c4d")).toEqual({ action: "approve", code: "1a2b3c4d" });
    expect(parseTextCommand("  rechazar 1A2B3C4D. ")).toEqual({ action: "reject", code: "1a2b3c4d" });
    expect(parseTextCommand("Approve #1a2b3c4d")).toEqual({ action: "approve", code: "1a2b3c4d" });
    expect(parseTextCommand("Aprueba 1a2b3c4d-5e6f")).toEqual({ action: "approve", code: "1a2b3c4d-5e6f" });
    expect(parseTextCommand("reject 1a2b3c4d")).toEqual({ action: "reject", code: "1a2b3c4d" });
  });

  it("ignores free text and malformed codes", () => {
    for (const bad of ["hola", "APROBAR", "APROBAR 1a2b3c", "APROBAR xyzxyzxy", "1a2b3c4d", "APROBAR 1a2b3c4d5", "APROBAR 1a2b3c4d por favor"]) {
      expect(parseTextCommand(bad)).toBeNull();
    }
  });
});

describe("uuid prefix resolution", () => {
  it("builds an inclusive uuid range for a canonical prefix", () => {
    expect(uuidPrefixBounds("1a2b3c4d")).toEqual({
      lo: "1a2b3c4d-0000-0000-0000-000000000000",
      hi: "1a2b3c4d-ffff-ffff-ffff-ffffffffffff",
    });
    expect(uuidPrefixBounds("1a2b3c4d-5e")).toEqual({
      lo: "1a2b3c4d-5e00-0000-0000-000000000000",
      hi: "1a2b3c4d-5eff-ffff-ffff-ffffffffffff",
    });
    expect(uuidPrefixBounds(ID)).toEqual({ lo: ID, hi: ID });
  });

  it("rejects non-canonical prefixes", () => {
    expect(uuidPrefixBounds("1a2b3c4")).toBeNull();
    expect(uuidPrefixBounds("1a2b3c4d5")).toBeNull();
    expect(uuidPrefixBounds("1a2b3c4g")).toBeNull();
  });

  it("classifies candidates as none / unique / ambiguous", () => {
    expect(resolvePrefix("3f2c1a4b", [])).toEqual({ kind: "none" });
    expect(resolvePrefix("3f2c1a4b", [ID, "aaaaaaaa-0000-4000-8000-000000000000"])).toEqual({ kind: "unique", transferId: ID });
    expect(resolvePrefix("3F2C1A4B", [ID.toUpperCase()])).toEqual({ kind: "unique", transferId: ID });
    expect(resolvePrefix("3f2c1a4b", [ID, "3f2c1a4b-0000-4000-8000-000000000000"])).toEqual({ kind: "ambiguous", count: 2 });
  });
});
