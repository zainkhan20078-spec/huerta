import { describe, expect, it } from "vitest";
import { digitsToUnits, LineFramer, MAX_FRAME_BUFFER, parseScaleLine } from "@/lib/scale/parse";

describe("parseScaleLine — spec formats", () => {
  it("ST,GS,+001.230kg -> 1230 g / 1.230 kg, stable", () => {
    expect(parseScaleLine("ST,GS,+001.230kg")).toEqual({ grams: 1230, kg: 1.23, stable: true, overload: false, unit: "kg" });
  });

  it("US,GS,+000.450kg -> 450 g, unstable", () => {
    expect(parseScaleLine("US,GS,+000.450kg")).toEqual({ grams: 450, kg: 0.45, stable: false, overload: false, unit: "kg" });
  });

  it("OL,GS,+999.999kg -> overload, never stable", () => {
    const r = parseScaleLine("OL,GS,+999.999kg");
    expect(r).toMatchObject({ overload: true, stable: false, grams: 999_999 });
  });

  it("OL without a readable weight is still an overload frame", () => {
    expect(parseScaleLine("OL,GS,  ----  kg")).toEqual({ grams: 0, kg: 0, stable: false, overload: true, unit: "kg" });
  });

  it("ST,NT,+0001.23 kg -> short decimals are right-padded (1230 g)", () => {
    expect(parseScaleLine("ST,NT,+0001.23 kg")).toMatchObject({ grams: 1230, stable: true, unit: "kg" });
  });

  it("ST,GS,-000.010kg -> negative grams (below tare)", () => {
    expect(parseScaleLine("ST,GS,-000.010kg")).toMatchObject({ grams: -10, kg: -0.01, stable: true });
  });

  it("ST,GS,+01230 g -> grams unit", () => {
    expect(parseScaleLine("ST,GS,+01230 g")).toEqual({ grams: 1230, kg: 1.23, stable: true, overload: false, unit: "g" });
  });

  it("bare '  1.230 kg' -> stable 1230 g", () => {
    expect(parseScaleLine("  1.230 kg")).toEqual({ grams: 1230, kg: 1.23, stable: true, overload: false, unit: "kg" });
  });

  it("decimal comma '1,230kg' -> 1230 g", () => {
    expect(parseScaleLine("1,230kg")).toMatchObject({ grams: 1230, unit: "kg" });
  });

  it.each(["", "   ", "hello", "ST,GS", "ST,GS,", "ST,XX,+001.230kg", "ST,US,+1.000kg", "1.230 lb", "12345", "+-1.230kg", "12:34:56", "1.2.3 kg", "kg", "x".repeat(200)])(
    "garbage %j -> null",
    (line) => {
      expect(parseScaleLine(line)).toBeNull();
    },
  );
});

describe("parseScaleLine — robustness", () => {
  it("never uses float multiplication (1.005 kg is 1005 g, not 1004)", () => {
    expect(parseScaleLine("ST,GS,+001.005kg")?.grams).toBe(1005);
    expect(parseScaleLine("ST,GS,+004.350kg")?.grams).toBe(4350);
    expect(parseScaleLine("ST,GS,+009.999kg")?.grams).toBe(9999);
  });

  it("rounds a 4th kg decimal half-up from the digit string", () => {
    expect(parseScaleLine("1.2345 kg")?.grams).toBe(1235);
    expect(parseScaleLine("1.2344 kg")?.grams).toBe(1234);
    expect(parseScaleLine("1230.5 g")?.grams).toBe(1231);
  });

  it("returns integers only", () => {
    for (const line of ["ST,GS,+001.230kg", "0,5 kg", "ST,GS,+00250 g", "1.2345 kg"]) {
      const r = parseScaleLine(line);
      expect(r).not.toBeNull();
      expect(Number.isInteger(r?.grams)).toBe(true);
    }
  });

  it("normalises -0", () => {
    expect(Object.is(parseScaleLine("ST,GS,-000.000kg")?.grams, 0)).toBe(true);
  });

  it("strips STX/ETX and other control bytes", () => {
    expect(parseScaleLine("\u0002ST,GS,+002.000kg\u0003")?.grams).toBe(2000);
  });

  it("accepts lowercase codes, mixed unit case and spaces around commas and the sign", () => {
    expect(parseScaleLine("st , gs , +  001.230 KG")).toMatchObject({ grams: 1230, stable: true });
    expect(parseScaleLine("ST,GS,   0.500Kg")?.grams).toBe(500);
  });

  it("treats a unit-less value as kg only when it has decimals", () => {
    expect(parseScaleLine("001.230")?.grams).toBe(1230);
    expect(parseScaleLine("001230")).toBeNull();
  });

  it("marks '?'-prefixed continuous output as unstable", () => {
    expect(parseScaleLine("?  0.750 kg")).toMatchObject({ grams: 750, stable: false });
  });

  it("parses Mettler MT-SICS responses", () => {
    expect(parseScaleLine("S S      1.230 kg")).toMatchObject({ grams: 1230, stable: true });
    expect(parseScaleLine("S D      0.410 kg")).toMatchObject({ grams: 410, stable: false });
    expect(parseScaleLine("S +")).toMatchObject({ overload: true, stable: false });
    expect(parseScaleLine("S -")).toBeNull();
  });
});

describe("digitsToUnits", () => {
  it("combines integer and fractional digit strings exactly", () => {
    expect(digitsToUnits("001", "230", 3)).toBe(1230);
    expect(digitsToUnits("0001", "23", 3)).toBe(1230);
    expect(digitsToUnits("1", "", 3)).toBe(1000);
    expect(digitsToUnits("01230", "", 0)).toBe(1230);
    expect(digitsToUnits("1", "2345", 3)).toBe(1235);
    expect(digitsToUnits("0", "9995", 3)).toBe(1000);
  });
});

describe("LineFramer", () => {
  it("splits on \\r\\n, \\r and \\n and drops empty lines", () => {
    const f = new LineFramer();
    expect(f.push("A\r\nB\rC\nD\n\n\r\n")).toEqual(["A", "B", "C", "D"]);
    expect(f.pending).toBe("");
  });

  it("keeps the partial tail across chunk boundaries", () => {
    const f = new LineFramer();
    expect(f.push("ST,GS,+00")).toEqual([]);
    expect(f.push("1.2")).toEqual([]);
    expect(f.push("30kg\r\nUS,GS")).toEqual(["ST,GS,+001.230kg"]);
    expect(f.pending).toBe("US,GS");
    expect(f.push(",+000.450kg\r\n")).toEqual(["US,GS,+000.450kg"]);
  });

  it("handles a CR/LF pair split between two chunks without emitting an empty line", () => {
    const f = new LineFramer();
    expect(f.push("ST,GS,+001.230kg\r")).toEqual(["ST,GS,+001.230kg"]);
    expect(f.push("\nST,GS,+001.240kg\r")).toEqual(["ST,GS,+001.240kg"]);
  });

  it("frames a byte-by-byte stream", () => {
    const f = new LineFramer();
    const out: string[] = [];
    for (const ch of "ST,GS,+001.230kg\r\nST,GS,+002.000kg\r\n") out.push(...f.push(ch));
    expect(out.map((l) => parseScaleLine(l)?.grams)).toEqual([1230, 2000]);
  });

  it("caps the unterminated buffer at 256 chars and still parses the next frame", () => {
    const f = new LineFramer();
    f.push("x".repeat(10_000));
    expect(f.pending.length).toBeLessThanOrEqual(MAX_FRAME_BUFFER);
    const lines = f.push("\r\nST,GS,+000.300kg\r\n");
    expect(lines.map(parseScaleLine).filter((r) => r !== null)).toEqual([{ grams: 300, kg: 0.3, stable: true, overload: false, unit: "kg" }]);
  });

  it("reset() discards the tail", () => {
    const f = new LineFramer();
    f.push("ST,GS");
    f.reset();
    expect(f.push(",+001.000kg\n")).toEqual([",+001.000kg"]);
  });
});
