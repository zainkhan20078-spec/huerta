import { describe, expect, it } from "vitest";
import { PAD_KEYS, padShown, padValue, press, type PadKey, type PadKind } from "@/lib/pos/pad";

/** Types the keys one after the other; "<" is delete. The last refusal comes with it. */
function type(keys: string, kind: PadKind, max?: number, from = ""): { text: string; refused: string | null } {
  let state = { text: from, refused: null as string | null };
  for (const key of keys) {
    const next = press(state.text, key === "<" ? "del" : (key as PadKey), kind, max);
    state = { text: next.text, refused: next.refused };
  }
  return state;
}
const text = (keys: string, kind: PadKind, max?: number) => type(keys, kind, max).text;

describe("euros", () => {
  it("adds up as on the till's paper, in cents, and keeps what was typed", () => {
    expect(text("282,25+310,15", "eur")).toBe("282,25+310,15");
    expect(padValue("282,25+310,15", "eur")).toBe(59_240);
    expect(padShown("282,25+310,15")).toBe("282,25 + 310,15");
    expect(padValue("282,25+", "eur")).toBe(28_225);
  });

  it("stops at the cents, and says why", () => {
    expect(type("7,125", "eur")).toEqual({ text: "7,12", refused: "En euros, dos decimales." });
  });

  it("refuses the key that goes over the most there can be, in a sum too", () => {
    expect(type("99999,99", "eur")).toEqual({ text: "99999,99", refused: null });
    expect(type("99999,99+1", "eur")).toEqual({ text: "99999,99+", refused: "Como mucho 99.999,99 €." });
    expect(type("10001", "eur", 1_000_000)).toEqual({ text: "1000", refused: "Como mucho 10.000 €." });
  });

  it("groups thousands on the screen, never in what is typed", () => {
    expect([padShown("1204,8"), padShown("1234567"), padShown("0,"), padShown("")]).toEqual(["1.204,8", "1.234.567", "0,", ""]);
  });
});

describe("kilos", () => {
  it("are grams: 0,350 and 0,35 and ,35 are the same", () => {
    expect(["0,350", "0,35", ",35"].map((keys) => padValue(text(keys, "kg"), "kg"))).toEqual([350, 350, 350]);
    expect(type("0,3501", "kg")).toEqual({ text: "0,350", refused: "En kilos, tres decimales: los gramos." });
    expect(padValue("12", "kg")).toBe(12_000);
  });

  it("350 can be typed: the form asks whether it was 0,350", () => {
    expect(padValue(text("350", "kg"), "kg")).toBe(350_000);
    expect(type("5001", "kg").refused).toBe("Como mucho 5.000 kg.");
  });
});

describe("units and crates", () => {
  it("units are whole", () => {
    expect(type("12,", "units")).toEqual({ text: "12", refused: "Aquí van unidades enteras." });
    expect(padValue("12", "units")).toBe(12);
  });

  it("crates are counted in quarters, and the last quarter tapped stands", () => {
    expect(padValue(text("5½", "crates"), "crates")).toBe(22);
    expect(text("5½¾", "crates")).toBe("5¾");
    expect(padValue(text("¼", "crates"), "crates")).toBe(1);
    expect(padValue(text("5½+3", "crates"), "crates")).toBe(34);
    expect(type("5½2", "crates")).toEqual({ text: "5½", refused: "Primero las cajas enteras, después el cuarto." });
    expect(type("101", "crates").refused).toBe("Como mucho 100 cajas.");
    expect(type("100¼", "crates").refused).toBe("Como mucho 100 cajas.");
    expect(type("5½", "eur").text).toBe("5");
  });
});

describe("one key", () => {
  it("a leading nought is no digit; a second comma or plus changes nothing", () => {
    expect([text("007", "eur"), text("0+05", "eur")]).toEqual(["7", "0+5"]);
    expect(type("1,,", "eur")).toEqual({ text: "1,", refused: "Ya hay una coma." });
    expect(type("+", "eur")).toEqual({ text: "", refused: "Primero escribe una cifra." });
    expect(text("5++3", "eur")).toBe("5+3");
    expect(text("5,+3", "eur")).toBe("5+3");
  });

  it("delete takes one key back, and on nothing it is not wrong", () => {
    expect(["12<", "0,5<<", "5+<", "5½<", "<"].map((keys) => type(keys, keys.includes("½") ? "crates" : "eur"))).toEqual([
      { text: "1", refused: null },
      { text: "0", refused: null },
      { text: "5", refused: null },
      { text: "5", refused: null },
      { text: "", refused: null },
    ]);
  });

  it("what is not a pad's text has no value", () => {
    for (const wrong of ["", "a", "1.5", "1,2,3", "+1", "1,234", "-1", "1e5"]) expect(padValue(wrong, "eur"), wrong).toBeNull();
    expect(padValue("1,5", "units")).toBeNull();
  });

  it("10,000 random keys for each kind: always a text with a value, never above the most, and a refused key changes nothing", () => {
    let seed = 28_122_026;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    for (const [kind, most] of [["eur", 9_999_999], ["kg", 5_000_000], ["units", 99_999], ["crates", 400]] as const) {
      let state = "";
      for (let i = 0; i < 10_000; i++) {
        const { text: next, refused } = press(state, PAD_KEYS[Math.floor(random() * PAD_KEYS.length)], kind);
        if (refused) expect(next).toBe(state);
        state = i % 40 === 39 ? "" : next;
        const value = padValue(state, kind);
        if (state === "") expect(value).toBeNull();
        else expect(value !== null && Number.isInteger(value) && value >= 0 && value <= most, `${kind} ${state}`).toBe(true);
      }
    }
  });
});
